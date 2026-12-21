import type { Db } from "./db";
import { assessFix, sanitize, type DeviceRole, type RawFix, type StoredFix, type FixVerdict } from "@/lib/core/tracking";
import { matchProgress, type ProgressState } from "@/lib/core/progress";
import { getProject, loadRoute } from "./repo";
import { publish } from "./infra";

export interface IngestResult {
  id: string;
  verdict: FixVerdict;
  progress?: ProgressState | null;
}

const toStored = (r: Record<string, unknown>): StoredFix => ({
  lat: r.lat as number,
  lon: r.lon as number,
  deviceTime: (r.device_time as Date).getTime(),
  receivedAt: (r.received_at as Date).getTime(),
  accuracyM: (r.accuracy_m as number) ?? null,
});

/**
 * Zentrale Verarbeitung JEDER Standortmeldung (OwnTracks, Traccar, Browser, Simulation).
 * Gerätezeit und Empfangszeit werden getrennt gespeichert. Ältere Nachträge werden
 * historisch einsortiert, verändern aber nie die "Jetzt"-Anzeige oder den Fortschritt.
 */
export async function ingestFix(
  db: Db,
  device: { id: string; projectId: string; role: DeviceRole },
  raw: RawFix,
  source: string,
  receivedAt: number,
): Promise<IngestResult> {
  const fix = sanitize(raw);
  const result = await db.tx(async (t) => {
    await t.query(`select id from devices where id=$1 for update`, [device.id]);
    const latestRow = await t.one<Record<string, unknown>>(
      `select lat, lon, device_time, received_at, accuracy_m from latest_device_positions where device_id=$1`,
      [device.id],
    );
    const tIso = new Date(Number.isFinite(fix.deviceTime) ? fix.deviceTime : receivedAt);
    const same = await t.one(
      `select 1 from location_updates where device_id=$1 and device_time=$2 and abs(lat-$3) < 1e-7 and abs(lon-$4) < 1e-7 limit 1`,
      [device.id, tIso, fix.lat, fix.lon],
    );
    const before = await t.one<Record<string, unknown>>(
      `select lat, lon, device_time, received_at, accuracy_m from location_updates
        where device_id=$1 and accepted and device_time < $2 order by device_time desc limit 1`,
      [device.id, tIso],
    );
    const jumps = await t.query<Record<string, unknown>>(
      `select lat, lon, device_time, received_at, accuracy_m from location_updates
        where device_id=$1 and not accepted and 'jump' = any(flags) and device_time > $2::timestamptz - interval '15 minutes'
        order by device_time asc`,
      [device.id, tIso],
    );
    const verdict = assessFix(device.role, fix, receivedAt, {
      latest: latestRow ? toStored(latestRow) : null,
      sameTimeExists: !!same,
      neighbourBefore: before ? toStored(before) : null,
      recentRejectedJumps: jumps.map(toStored),
    });

    // Streckenzuordnung (nur Fahrer, nur akzeptierte Fixes)
    let progress: ProgressState | null = null;
    let routeM: number | null = null;
    let matchState: string | null = null;
    let offtrack: number | null = null;
    let routeVersionId: string | null = null;
    if (device.role === "rider" && verdict.accept) {
      const project = await getProject(t, device.projectId);
      const route = await loadRoute(t, project?.activeRouteVersionId ?? null);
      if (route) {
        routeVersionId = route.id;
        const pr = await t.one<{ state: ProgressState; route_version_id: string | null }>(
          `select state, route_version_id from rider_progress where project_id=$1 for update`,
          [device.projectId],
        );
        const prev = pr && pr.route_version_id === route.id ? pr.state : null;
        if (verdict.updatesLatest) {
          progress = matchProgress(route.index, prev, { ...fix, at: verdict.effectiveTime });
          await t.query(
            `insert into rider_progress(project_id, route_version_id, state, updated_at) values ($1,$2,$3::jsonb, now())
             on conflict (project_id) do update set route_version_id=excluded.route_version_id, state=excluded.state, updated_at=now()`,
            [device.projectId, route.id, JSON.stringify(progress)],
          );
          routeM = progress.state === "ok" || progress.state === "manuell" ? progress.m : null;
          matchState = progress.state;
          offtrack = progress.offTrackM;
        } else {
          // Nachtrag: nur historisch zuordnen, Fortschritt bleibt unberührt
          const n = route.index.nearest(fix);
          routeM = n ? n.m : null;
          offtrack = n ? n.distM : null;
          matchState = "nachtrag";
        }
      }
    }

    const ins = await t.one<{ id: string }>(
      `insert into location_updates(project_id, device_id, role, lat, lon, device_time, received_at, accuracy_m, speed_mps, heading_deg,
         altitude_m, battery_pct, source, accepted, flags, reason, route_version_id, route_m, match_state, offtrack_m)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) returning id`,
      [
        device.projectId,
        device.id,
        device.role,
        Number.isFinite(fix.lat) ? fix.lat : 0,
        Number.isFinite(fix.lon) ? fix.lon : 0,
        new Date(verdict.effectiveTime),
        new Date(receivedAt),
        fix.accuracyM,
        fix.speedMps,
        fix.headingDeg,
        fix.altitudeM,
        fix.batteryPct,
        source,
        verdict.accept,
        verdict.flags,
        verdict.reason ?? null,
        routeVersionId,
        routeM,
        matchState,
        offtrack,
      ],
    );
    if (verdict.accept && verdict.updatesLatest) {
      await t.query(
        `insert into latest_device_positions(device_id, project_id, location_update_id, lat, lon, device_time, received_at, accuracy_m, speed_mps, heading_deg, battery_pct, source)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         on conflict (device_id) do update set location_update_id=excluded.location_update_id, lat=excluded.lat, lon=excluded.lon,
           device_time=excluded.device_time, received_at=excluded.received_at, accuracy_m=excluded.accuracy_m, speed_mps=excluded.speed_mps,
           heading_deg=excluded.heading_deg, battery_pct=excluded.battery_pct, source=excluded.source
         where latest_device_positions.device_time < excluded.device_time`,
        [
          device.id,
          device.projectId,
          ins!.id,
          fix.lat,
          fix.lon,
          new Date(verdict.effectiveTime),
          new Date(receivedAt),
          fix.accuracyM,
          fix.speedMps,
          fix.headingDeg,
          fix.batteryPct,
          source,
        ],
      );
    }
    return { id: ins!.id, verdict, progress };
  });
  if (result.verdict.accept) publish({ projectId: device.projectId, type: "position" });
  return result;
}
