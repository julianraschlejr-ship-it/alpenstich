import crypto from "node:crypto";
import type { Db } from "./db";
import { audit, publish } from "./infra";
import { ApiError } from "./http";
import { getProject, listStops, loadRoute, mapStop, projectClock, type Project } from "./repo";
import { hashPassword, randomToken, sha256 } from "./auth";
import { buildRouteModel, displayGeometry, elevationProfile, parseGpx, GpxError } from "@/lib/core/gpx";
import { validateTransition, STOP_STATUS_LABEL, type StopStatus, type PinPrecision, type StopKind } from "@/lib/core/stops";
import { manualProgress, type ProgressState } from "@/lib/core/progress";
import type { Role } from "@/lib/core/permissions";
import type { MessageCode } from "@/lib/core/messages";
import type { LatLon } from "@/lib/core/geo";

export interface Actor {
  id: string | null;
  label: string;
}

async function nowFor(db: Db, project: Project) {
  return (await projectClock(db, project)).now;
}

/* =============================== GPX / Routen =============================== */

export async function importRoute(
  db: Db,
  projectId: string,
  actor: Actor,
  file: { name: string; bytes: Buffer },
  opts: { activate?: boolean; isDemo?: boolean; label?: string } = {},
) {
  const sha = crypto.createHash("sha256").update(file.bytes).digest("hex");
  const existing = await db.one<{ id: string; version: number }>(`select id, version from route_versions where project_id=$1 and original_sha256=$2`, [projectId, sha]);
  if (existing) return { routeVersionId: existing.id, version: existing.version, duplicate: true, warnings: ["Identische Datei bereits als Version " + existing.version + " vorhanden – keine neue Version gespeichert."] };
  let parsed;
  try {
    parsed = parseGpx(file.bytes.toString("utf8"), file.bytes.length);
  } catch (e) {
    if (e instanceof GpxError) throw new ApiError(422, e.message, { code: e.code });
    throw e;
  }
  const model = buildRouteModel(parsed);
  const display = displayGeometry(model, model.points.length > 20000 ? 12 : 6);
  const profile = elevationProfile(model);
  const warnings = [...parsed.warnings];
  for (const g of model.stats.gaps)
    warnings.push(`Lücke zwischen Segmenten bei km ${(g.atM / 1000).toFixed(1)} (${Math.round(g.straightM)} m Luftlinie) – nicht verbunden, nicht in Distanz enthalten.`);
  if (!model.stats.hasElevation) warnings.push("Keine (vollständigen) Höhendaten – kein Höhenprofil, ETA ohne Steigungen.");
  const ver = await db.tx(async (t) => {
    const v = await t.one<{ n: number }>(`select coalesce(max(version),0)+1 as n from route_versions where project_id=$1`, [projectId]);
    const row = await t.one<{ id: string }>(
      `insert into route_versions(project_id, version, is_demo, label, original_filename, original_sha256, original_bytes, original_gpx, stats, points, display_geojson, profile, waypoints, warnings, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15) returning id`,
      [
        projectId,
        v!.n,
        !!opts.isDemo,
        opts.label ?? parsed.name,
        file.name.slice(0, 200),
        sha,
        file.bytes.length,
        file.bytes.toString("utf8"),
        JSON.stringify(model.stats),
        JSON.stringify(model.points),
        JSON.stringify(display),
        JSON.stringify(profile),
        JSON.stringify(parsed.waypoints),
        JSON.stringify(warnings),
        actor.id,
      ],
    );
    if (db.hasPostgis) {
      const segs: number[][][] = [];
      for (const p of model.points) {
        segs[p[3]] ??= [];
        segs[p[3]].push([p[1], p[0], p[2] ?? 0]);
      }
      await t.query(`update route_versions set geom = ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) where id=$1`, [
        row!.id,
        JSON.stringify({ type: "MultiLineString", coordinates: segs.filter(Boolean) }),
      ]);
    }
    return { id: row!.id, version: v!.n };
  });
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "route_import", entity: "route_version", entityId: ver.id, details: { file: file.name, sha, version: ver.version, km: model.stats.totalM / 1000 } });
  const project = await getProject(db, projectId);
  if (opts.activate || !project?.activeRouteVersionId) await activateRoute(db, projectId, ver.id, actor);
  return { routeVersionId: ver.id, version: ver.version, duplicate: false, warnings, stats: model.stats };
}

/**
 * Aktiviert eine Routenversion. Historische Standortdaten behalten ihre ursprüngliche
 * Zuordnung (route_version_id + route_m) und werden NICHT umgedeutet.
 * Stopps mit Treffpunkt werden neu projiziert; deutliche Abweichungen → "zu prüfen".
 */
export async function activateRoute(db: Db, projectId: string, routeVersionId: string, actor: Actor) {
  const route = await loadRoute(db, routeVersionId);
  if (!route) throw new ApiError(404, "Routenversion nicht gefunden");
  const stops = await listStops(db, projectId);
  const changes: Array<{ code: string; offsetM: number; km: number; flagged: boolean }> = [];
  await db.tx(async (t) => {
    await t.query(`update projects set active_route_version_id=$2 where id=$1`, [projectId, routeVersionId]);
    await t.query(`delete from rider_progress where project_id=$1`, [projectId]);
    for (const s of stops) {
      if (!s.rider) {
        await t.query(`update stops set route_m=null, route_offset_m=null, route_version_id=$2 where id=$1`, [s.id, routeVersionId]);
        continue;
      }
      const n = route.index.nearest(s.rider);
      const flagged = !n || n.distM > 150 || (s.routeM != null && Math.abs(n.m - s.routeM) > 2000 && s.routeVersionId !== routeVersionId);
      const demote = flagged && (s.status === "confirmed");
      await t.query(
        `update stops set route_m=$2, route_offset_m=$3, route_version_id=$4, status=case when $5 then 'review' else status end, version=version+1 where id=$1`,
        [s.id, n?.m ?? null, n?.distM ?? null, routeVersionId, demote],
      );
      changes.push({ code: s.code, offsetM: n?.distM ?? Infinity, km: (n?.m ?? 0) / 1000, flagged });
    }
    const pois = await t.query<{ id: string; lat: number; lon: number }>(`select id, lat, lon from route_pois where project_id=$1`, [projectId]);
    for (const p of pois) await t.query(`update route_pois set route_m=$2 where id=$1`, [p.id, route.index.nearest(p)?.m ?? null]);
  });
  // Fortschritt aus letzter Fahrerposition neu (ohne Vorzustand) zuordnen – als "neu zugeordnet" protokolliert
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "route_activate", entity: "route_version", entityId: routeVersionId, details: { version: route.version, stopChecks: changes } });
  publish({ projectId, type: "route" });
  return { changes };
}

/* =============================== Stopps =============================== */

export interface StopPatch {
  code?: string;
  name?: string;
  kind?: StopKind;
  plannedKm?: number;
  rider?: LatLon | null;
  riderPrecision?: PinPrecision;
  parking?: LatLon | null;
  parkingPrecision?: PinPrecision;
  footpathNote?: string | null;
  maxStopMin?: number;
  materials?: Array<{ label: string; done: boolean }>;
  tasks?: Array<{ label: string; done: boolean }>;
  accessNotes?: string | null;
  parkingRights?: string | null;
  passNotes?: string | null;
  closures?: string | null;
  fallbackStopId?: string | null;
  plannedRiderEta?: number | null;
  plannedCrewEta?: number | null;
  active?: boolean;
}

export async function createStop(db: Db, projectId: string, actor: Actor, p: { code: string; name: string; plannedKm: number; kind: StopKind }) {
  const so = await db.one<{ n: number }>(`select coalesce(max(sort_order),0)+10 as n from stops where project_id=$1`, [projectId]);
  const row = await db.one<Record<string, unknown>>(
    `insert into stops(project_id, code, name, planned_km, kind, sort_order, status, updated_by) values ($1,$2,$3,$4,$5,$6,'draft',$7) returning *`,
    [projectId, p.code, p.name, p.plannedKm, p.kind, so!.n, actor.id],
  ).catch((e) => {
    if (String(e.message).includes("unique")) throw new ApiError(409, `Code ${p.code} existiert bereits`);
    throw e;
  });
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "stop_create", entity: "stop", entityId: row!.id as string, details: p });
  await normalizeOrder(db, projectId);
  publish({ projectId, type: "stop" });
  return mapStop(row as never);
}

async function normalizeOrder(db: Db, projectId: string) {
  const rows = await db.query<{ id: string }>(`select id from stops where project_id=$1 order by sort_order, planned_km`, [projectId]);
  for (let i = 0; i < rows.length; i++) await db.query(`update stops set sort_order=$2 where id=$1`, [rows[i].id, (i + 1) * 10]);
}

/** Aktualisiert einen Stopp mit optimistischer Sperre. Konflikte werden gemeldet, nie still überschrieben. */
export async function updateStop(db: Db, projectId: string, stopId: string, baseVersion: number, patch: StopPatch, actor: Actor) {
  const cur = await db.one<Record<string, unknown>>(`select * from stops where id=$1 and project_id=$2`, [stopId, projectId]);
  if (!cur) throw new ApiError(404, "Stopp nicht gefunden");
  const curStop = mapStop(cur as never);
  if (curStop.version !== baseVersion) throw new ApiError(409, "Konflikt: Der Stopp wurde inzwischen geändert.", { current: curStop });
  const project = (await getProject(db, projectId))!;
  const route = await loadRoute(db, project.activeRouteVersionId);
  const sets: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, v: unknown, cast = "") => {
    vals.push(v);
    sets.push(`${col}=$${vals.length + 2}${cast}`);
  };
  const warnings: string[] = [];
  if (patch.code !== undefined) add("code", patch.code);
  if (patch.name !== undefined) add("name", patch.name);
  if (patch.kind !== undefined) add("kind", patch.kind);
  if (patch.plannedKm !== undefined) add("planned_km", patch.plannedKm);
  if (patch.rider !== undefined) {
    add("rider_lat", patch.rider?.lat ?? null);
    add("rider_lon", patch.rider?.lon ?? null);
    add("rider_precision", patch.rider ? (patch.riderPrecision ?? "approx") : "none");
    add("is_demo_pin", false);
    if (patch.rider && route) {
      const n = route.index.nearest(patch.rider);
      add("route_m", n?.m ?? null);
      add("route_offset_m", n?.distM ?? null);
      add("route_version_id", route.id);
      if (n && n.distM > 100) warnings.push(`Fahrer-Treffpunkt liegt ${Math.round(n.distM)} m neben der GPX.`);
      if (n && Math.abs(n.m / 1000 - (patch.plannedKm ?? curStop.plannedKm)) > 5)
        warnings.push(`Treffpunkt liegt bei km ${(n.m / 1000).toFixed(1)} statt geplant km ${(patch.plannedKm ?? curStop.plannedKm).toFixed(0)}.`);
    } else if (!patch.rider) {
      add("route_m", null);
      add("route_offset_m", null);
    }
  } else if (patch.riderPrecision !== undefined) add("rider_precision", patch.riderPrecision);
  if (patch.parking !== undefined) {
    add("parking_lat", patch.parking?.lat ?? null);
    add("parking_lon", patch.parking?.lon ?? null);
    add("parking_precision", patch.parking ? (patch.parkingPrecision ?? "approx") : "none");
    if (patch.rider === undefined) add("is_demo_pin", false);
  } else if (patch.parkingPrecision !== undefined) add("parking_precision", patch.parkingPrecision);
  if ((patch.rider === null || patch.parking === null) && ["confirmed", "done"].includes(curStop.status)) {
    add("status", "review");
    warnings.push("Pin entfernt – Stopp ist wieder „zu prüfen“.");
  }
  const simple: Array<[keyof StopPatch, string, string?]> = [
    ["footpathNote", "footpath_note"],
    ["maxStopMin", "max_stop_min"],
    ["accessNotes", "access_notes"],
    ["parkingRights", "parking_rights"],
    ["passNotes", "pass_notes"],
    ["closures", "closures"],
    ["fallbackStopId", "fallback_stop_id"],
    ["active", "active"],
  ];
  for (const [k, col] of simple) if (patch[k] !== undefined) add(col, patch[k]);
  if (patch.materials !== undefined) add("materials", JSON.stringify(patch.materials), "::jsonb");
  if (patch.tasks !== undefined) add("tasks", JSON.stringify(patch.tasks), "::jsonb");
  if (patch.plannedRiderEta !== undefined) add("planned_rider_eta", patch.plannedRiderEta ? new Date(patch.plannedRiderEta) : null);
  if (patch.plannedCrewEta !== undefined) add("planned_crew_eta", patch.plannedCrewEta ? new Date(patch.plannedCrewEta) : null);
  if (!sets.length) return { stop: curStop, warnings };
  const row = await db.one<Record<string, unknown>>(
    `update stops set ${sets.join(", ")}, version=version+1, updated_at=now(), updated_by=$${vals.length + 3} where id=$1 and version=$2 returning *`,
    [stopId, baseVersion, ...vals, actor.id],
  );
  if (!row) throw new ApiError(409, "Konflikt: Der Stopp wurde inzwischen geändert.");
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "stop_update", entity: "stop", entityId: stopId, details: { code: curStop.code, patch } });
  publish({ projectId, type: "stop" });
  return { stop: mapStop(row as never), warnings };
}

export async function setStopStatus(db: Db, projectId: string, stopId: string, to: StopStatus, actor: Actor, note?: string) {
  const project = (await getProject(db, projectId))!;
  const now = await nowFor(db, project);
  const cur = await db.one<Record<string, unknown>>(`select * from stops where id=$1 and project_id=$2`, [stopId, projectId]);
  if (!cur) throw new ApiError(404, "Stopp nicht gefunden");
  const s = mapStop(cur as never);
  const err = validateTransition(s, to);
  if (err) throw new ApiError(422, err);
  await db.tx(async (t) => {
    await t.query(
      `update stops set status=$2, version=version+1, updated_at=now(), updated_by=$3,
         rider_departed_at = case when $2='done' and rider_departed_at is null then $4::timestamptz else rider_departed_at end
       where id=$1`,
      [stopId, to, actor.id, new Date(now)],
    );
    await t.query(`insert into stop_status_events(project_id, stop_id, from_status, to_status, actor_user_id, actor_label, note, at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [
      projectId,
      stopId,
      s.status,
      to,
      actor.id,
      actor.label,
      note ?? null,
      new Date(now),
    ]);
  });
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "stop_status", entity: "stop", entityId: stopId, details: { code: s.code, from: s.status, to, note } });
  if (to === "skipped") {
    // automatische Info an alle: Stopp ausgelassen
    const stops = await listStops(db, projectId);
    const { alternativeAfter } = await import("@/lib/core/stops");
    const alt = alternativeAfter(stops, stops.find((x) => x.id === stopId)!);
    await postMessage(db, projectId, { id: crypto.randomUUID(), code: "MISSED", body: `${s.code} ${s.name} ausgelassen. ${alt ? `Nächster bestätigter Treffpunkt: ${alt.code} ${alt.name}.` : "KEIN bestätigter Ersatz!"}`, stopId, createdAt: now }, { id: actor.id, label: actor.label }, "system");
  }
  publish({ projectId, type: "stop" });
  return { ok: true, label: STOP_STATUS_LABEL[to] };
}

export async function stopEvent(db: Db, projectId: string, stopId: string, ev: "rider_arrived" | "rider_departed" | "crew_arrived" | "reset_times", actor: Actor) {
  const project = (await getProject(db, projectId))!;
  const now = new Date(await nowFor(db, project));
  const col = { rider_arrived: "rider_arrived_at", rider_departed: "rider_departed_at", crew_arrived: "crew_arrived_at" } as const;
  if (ev === "reset_times") await db.query(`update stops set rider_arrived_at=null, rider_departed_at=null, crew_arrived_at=null, version=version+1 where id=$1 and project_id=$2`, [stopId, projectId]);
  else await db.query(`update stops set ${col[ev]}=$3, version=version+1, updated_at=now() where id=$1 and project_id=$2`, [stopId, projectId, now]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: `stop_${ev}`, entity: "stop", entityId: stopId, details: { at: now.toISOString() } });
  publish({ projectId, type: "stop" });
}

export async function reorderStop(db: Db, projectId: string, stopId: string, dir: -1 | 1, actor: Actor) {
  const rows = await db.query<{ id: string; sort_order: number }>(`select id, sort_order from stops where project_id=$1 order by sort_order`, [projectId]);
  const i = rows.findIndex((r) => r.id === stopId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return;
  await db.query(`update stops set sort_order=$2, version=version+1 where id=$1`, [rows[i].id, rows[j].sort_order]);
  await db.query(`update stops set sort_order=$2, version=version+1 where id=$1`, [rows[j].id, rows[i].sort_order]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "stop_reorder", entity: "stop", entityId: stopId, details: { dir } });
  publish({ projectId, type: "stop" });
}

export async function deleteStop(db: Db, projectId: string, stopId: string, actor: Actor) {
  const s = await db.one<{ code: string }>(`delete from stops where id=$1 and project_id=$2 returning code`, [stopId, projectId]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "stop_delete", entity: "stop", entityId: stopId, details: s ?? {} });
  publish({ projectId, type: "stop" });
}

export async function setEtaOverride(db: Db, projectId: string, stopId: string, at: number | null, actor: Actor) {
  await db.query(`update stops set rider_eta_override=$3, rider_eta_override_by=$4, version=version+1 where id=$1 and project_id=$2`, [stopId, projectId, at ? new Date(at) : null, actor.id]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "eta_override", entity: "stop", entityId: stopId, details: { at } });
  publish({ projectId, type: "stop" });
}

/* =============================== Fortschritt =============================== */
export async function overrideProgress(db: Db, projectId: string, m: number, actor: Actor, note?: string) {
  const project = (await getProject(db, projectId))!;
  const route = await loadRoute(db, project.activeRouteVersionId);
  if (!route) throw new ApiError(422, "Keine aktive Route");
  if (m < 0 || m > route.stats.totalM) throw new ApiError(422, "km ausserhalb der Route");
  const now = await nowFor(db, project);
  const prev = await db.one<{ state: ProgressState }>(`select state from rider_progress where project_id=$1`, [projectId]);
  const st = manualProgress(m, now);
  await db.query(
    `insert into rider_progress(project_id, route_version_id, state) values ($1,$2,$3::jsonb)
     on conflict (project_id) do update set state=excluded.state, route_version_id=excluded.route_version_id, updated_at=now()`,
    [projectId, route.id, JSON.stringify(st)],
  );
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "progress_override", details: { fromM: prev?.state.m ?? null, toM: m, note } });
  publish({ projectId, type: "state" });
}

/* =============================== Nachrichten =============================== */
export async function postMessage(
  db: Db,
  projectId: string,
  m: { id: string; code: MessageCode; body?: string | null; stopId?: string | null; createdAt: number },
  actor: Actor,
  role: Role | "system",
) {
  const project = (await getProject(db, projectId))!;
  const receivedAt = new Date(await nowFor(db, project));
  // Idempotent: identische ID (Offline-Wiederholung) wird nicht doppelt gespeichert
  const row = await db.one<{ id: string; received_at: Date }>(
    `insert into messages(id, project_id, sender_user_id, sender_label, sender_role, code, body, stop_id, created_at, received_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (id) do nothing returning id, received_at`,
    [m.id, projectId, actor.id, actor.label, role, m.code, m.body ?? null, m.stopId ?? null, new Date(Math.min(m.createdAt, receivedAt.getTime() + 60000)), receivedAt],
  );
  const existing = row ?? (await db.one<{ id: string; received_at: Date; project_id: string }>(`select id, received_at, project_id from messages where id=$1`, [m.id]));
  if (!existing || ("project_id" in existing && existing.project_id !== projectId)) throw new ApiError(409, "Nachrichten-ID ungültig");
  publish({ projectId, type: "message" });
  console.info(`[nachricht] ${m.code} von Rolle ${role}${row ? "" : " (Wiederholung)"}`);
  return { id: existing.id, receivedAt: existing.received_at.getTime(), duplicate: !row };
}

export async function ackMessage(db: Db, projectId: string, messageId: string, userId: string) {
  const m = await db.one(`select 1 from messages where id=$1 and project_id=$2`, [messageId, projectId]);
  if (!m) throw new ApiError(404, "Nachricht nicht gefunden");
  await db.query(`insert into message_acks(message_id, user_id) values ($1,$2) on conflict do nothing`, [messageId, userId]);
  publish({ projectId, type: "message" });
}

/* =============================== Verpflegung / Übergaben =============================== */
export async function prepareHandover(db: Db, projectId: string, stopId: string, items: Array<{ label: string; qty: number; carbsG: number; sodiumMg: number; fluidMl: number; productId: string | null }>, actor: Actor) {
  await db.tx(async (t) => {
    await t.query(`delete from handovers where project_id=$1 and stop_id=$2 and confirmed_at is null`, [projectId, stopId]);
    for (const i of items)
      await t.query(
        `insert into handovers(project_id, stop_id, product_id, label, planned_qty, carbs_g, sodium_mg, fluid_ml) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [projectId, stopId, i.productId, i.label, i.qty, i.carbsG, i.sodiumMg, i.fluidMl],
      );
  });
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "handover_prepare", entity: "stop", entityId: stopId, details: { items } });
  publish({ projectId, type: "stop" });
}

export async function confirmHandover(db: Db, projectId: string, handoverId: string, actualQty: number, actor: Actor) {
  const project = (await getProject(db, projectId))!;
  const now = new Date(await nowFor(db, project));
  const r = await db.one(`update handovers set actual_qty=$3, confirmed_by=$4, confirmed_at=$5 where id=$1 and project_id=$2 returning id`, [handoverId, projectId, actualQty, actor.id, now]);
  if (!r) throw new ApiError(404, "Übergabe nicht gefunden");
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "handover_confirm", entity: "handover", entityId: handoverId, details: { actualQty } });
  publish({ projectId, type: "stop" });
}

/* =============================== Geräte / Zugänge =============================== */
export async function createDevice(db: Db, projectId: string, p: { role: "rider" | "vehicle"; label: string; personName?: string | null; source: "owntracks" | "traccar" | "browser" | "app"; userId?: string | null }, actor: Actor) {
  const token = randomToken(24);
  const ingestUsername = `${p.role === "rider" ? "fahrer" : "auto"}-${crypto.randomBytes(3).toString("hex")}`;
  const row = await db.one<{ id: string }>(
    `insert into devices(project_id, role, label, person_name, user_id, source, ingest_username, token_hash, token_hint) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [projectId, p.role, p.label, p.personName ?? null, p.userId ?? null, p.source, ingestUsername, sha256(token), token.slice(-4)],
  );
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "device_create", entity: "device", entityId: row!.id, details: { role: p.role, label: p.label, source: p.source } });
  return { id: row!.id, token, ingestUsername };
}

/**
 * Native App (Android/iOS): Das angemeldete Crew-Mitglied registriert sein Handy selbst als Tracker.
 * Pro Person und Rolle gibt es genau ein App-Gerät; erneutes Registrieren erneuert das Token
 * (das alte wird ungültig). Das Token wird nur einmal an die App übergeben und nur gehasht gespeichert.
 */
export async function deleteAllMessages(db: Db, projectId: string, actor: Actor) {
  const rows = await db.query<{ id: string }>(`delete from messages where project_id=$1 returning id`, [projectId]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "messages_delete_all", entity: "message", details: { count: rows.length } });
  publish({ projectId, type: "message" });
  return { deleted: rows.length };
}

export async function registerAppDevice(db: Db, projectId: string, user: { id: string; label: string }, role: "rider" | "vehicle", platform: string, actor: Actor) {
  const existing = await db.one<{ id: string }>(
    `select id from devices where project_id=$1 and user_id=$2 and role=$3 and source='app' order by created_at desc limit 1`,
    [projectId, user.id, role],
  );
  const label = `App ${role === "rider" ? "Fahrer" : "Auto"} (${platform})`;
  if (existing) {
    await db.query(`update devices set label=$2, tracking_enabled=true where id=$1`, [existing.id, label]);
    const r = await rotateDeviceToken(db, projectId, existing.id, actor);
    return { id: existing.id, ...r };
  }
  return createDevice(db, projectId, { role, label, personName: user.label, source: "app", userId: user.id }, actor);
}

export async function rotateDeviceToken(db: Db, projectId: string, deviceId: string, actor: Actor) {
  const token = randomToken(24);
  const r = await db.one<{ ingest_username: string }>(`update devices set token_hash=$3, token_hint=$4, revoked_at=null where id=$1 and project_id=$2 returning ingest_username`, [deviceId, projectId, sha256(token), token.slice(-4)]);
  if (!r) throw new ApiError(404, "Gerät nicht gefunden");
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "device_rotate", entity: "device", entityId: deviceId });
  return { token, ingestUsername: r.ingest_username };
}

export async function setDeviceState(db: Db, projectId: string, deviceId: string, p: { trackingEnabled?: boolean; revoke?: boolean; userId?: string | null }, actor: Actor) {
  if (p.trackingEnabled !== undefined) await db.query(`update devices set tracking_enabled=$3 where id=$1 and project_id=$2`, [deviceId, projectId, p.trackingEnabled]);
  if (p.revoke) await db.query(`update devices set revoked_at=now(), token_hash=null where id=$1 and project_id=$2`, [deviceId, projectId]);
  if (p.userId !== undefined) await db.query(`update devices set user_id=$3 where id=$1 and project_id=$2`, [deviceId, projectId, p.userId]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "device_state", entity: "device", entityId: deviceId, details: p });
  publish({ projectId, type: "position" });
}

export async function addMember(db: Db, projectId: string, p: { email: string; displayName: string; role: Role; password: string; phone?: string | null }, actor: Actor) {
  const email = p.email.trim().toLowerCase();
  let u = await db.one<{ id: string }>(`select id from users where email=$1`, [email]);
  if (!u) u = await db.one<{ id: string }>(`insert into users(email, display_name, password_hash) values ($1,$2,$3) returning id`, [email, p.displayName, hashPassword(p.password)]);
  await db.query(
    `insert into memberships(project_id, user_id, role, phone) values ($1,$2,$3,$4)
     on conflict (project_id, user_id) do update set role=excluded.role, phone=excluded.phone, revoked_at=null`,
    [projectId, u!.id, p.role, p.phone ?? null],
  );
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "member_add", entity: "user", entityId: u!.id, details: { email, role: p.role } });
  return { userId: u!.id };
}

export async function revokeMember(db: Db, projectId: string, userId: string, actor: Actor) {
  await db.query(`update memberships set revoked_at=now() where project_id=$1 and user_id=$2`, [projectId, userId]);
  await db.query(`delete from sessions where user_id=$1 and user_id in (select id from users where is_guest)`, [userId]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "member_revoke", entity: "user", entityId: userId });
}

export async function createGuestLink(db: Db, projectId: string, p: { label: string; hours: number }, actor: Actor) {
  const token = randomToken(24);
  const expires = new Date(Date.now() + p.hours * 3600000);
  const row = await db.one<{ id: string }>(`insert into guest_links(project_id, label, token_hash, expires_at, created_by) values ($1,$2,$3,$4,$5) returning id`, [projectId, p.label, sha256(token), expires, actor.id]);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "guest_link_create", entity: "guest_link", entityId: row!.id, details: { label: p.label, expires } });
  return { id: row!.id, token, expiresAt: expires.getTime() };
}

/** Gast-Link einlösen: erzeugt einen Gast-Benutzer mit zeitlich begrenzter Rolle "guest". */
export async function redeemGuestLink(db: Db, token: string) {
  const g = await db.one<{ id: string; project_id: string; label: string; expires_at: Date }>(
    `select id, project_id, label, expires_at from guest_links where token_hash=$1 and revoked_at is null and expires_at > now()`,
    [sha256(token)],
  );
  if (!g) throw new ApiError(403, "Gast-Link ungültig oder abgelaufen");
  const u = await db.one<{ id: string }>(`insert into users(email, display_name, is_guest) values ($1,$2,true) returning id`, [`gast-${crypto.randomUUID()}@guest.local`, `Gast (${g.label})`]);
  await db.query(`insert into memberships(project_id, user_id, role, expires_at, guest_link_id) values ($1,$2,'guest',$3,$4)`, [g.project_id, u!.id, g.expires_at, g.id]);
  await audit(db, { projectId: g.project_id, actorLabel: `Gast (${g.label})`, action: "guest_link_redeem", entity: "guest_link", entityId: g.id });
  return { userId: u!.id, projectId: g.project_id, expiresAt: g.expires_at };
}

/* =============================== Export / Löschung =============================== */
export async function exportProject(db: Db, projectId: string) {
  const tables = ["projects", "stops", "stop_status_events", "route_pois", "devices", "location_updates", "messages", "message_acks", "fuel_products", "fuel_plans", "inventory", "handovers", "incidents", "audit_events"];
  const out: Record<string, unknown> = { exportedAt: new Date().toISOString(), note: "Export Projekt Alpenstich – enthält Standorthistorie (personenbezogen)." };
  for (const t of tables) {
    const where = t === "projects" ? "id=$1" : t === "message_acks" ? "message_id in (select id from messages where project_id=$1)" : "project_id=$1";
    let rows = await db.query<Record<string, unknown>>(`select * from ${t} where ${where}`, [projectId]);
    if (t === "devices") rows = rows.map(({ token_hash: _t, ...r }) => r);
    out[t] = rows.map(({ geog: _g, rider_geog: _r, parking_geog: _p, ...r }) => r);
  }
  out.route_versions = await db.query(`select id, version, original_filename, original_sha256, original_gpx, stats, created_at from route_versions where project_id=$1`, [projectId]);
  out.memberships = await db.query(`select u.email, u.display_name, m.role, m.phone, m.created_at from memberships m join users u on u.id=m.user_id where project_id=$1`, [projectId]);
  return out;
}

export async function deleteLocationHistory(db: Db, projectId: string, actor: Actor) {
  const n = await db.one<{ n: number }>(`select count(*)::int as n from location_updates where project_id=$1`, [projectId]);
  await db.tx(async (t) => {
    await t.query(`delete from latest_device_positions where project_id=$1`, [projectId]);
    await t.query(`delete from location_updates where project_id=$1`, [projectId]);
    await t.query(`delete from rider_progress where project_id=$1`, [projectId]);
    await t.query(`delete from crew_route_legs where project_id=$1 and kind='live'`, [projectId]);
  });
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "history_delete", details: { deleted: n?.n } });
  publish({ projectId, type: "position" });
  return { deleted: n?.n ?? 0 };
}

export async function deleteProject(db: Db, projectId: string) {
  await db.query(`update projects set active_route_version_id=null where id=$1`, [projectId]);
  await db.query(`delete from projects where id=$1`, [projectId]);
  await db.query(`delete from users where is_guest and id not in (select user_id from memberships)`);
}
