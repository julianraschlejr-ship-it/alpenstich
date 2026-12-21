import type { Db } from "./db";
import { sha256 } from "./auth";
import { DemoRoutingAdapter, routingFromEnv, type RoutingAdapter } from "./routing";
import type { LoadedRoute, Project, Stop } from "./repo";
import { crewSequence } from "@/lib/core/stops";
import { haversineM, type LatLon } from "@/lib/core/geo";

export function routerFor(project: Project, route: LoadedRoute | null): RoutingAdapter {
  if (project.isDemo && route) return new DemoRoutingAdapter(route.index);
  return routingFromEnv();
}

export interface Leg {
  id: string;
  kind: "planned" | "live";
  fromStopId: string | null;
  toStopId: string | null;
  ok: boolean;
  error: string | null;
  provider: string;
  coordinates: Array<[number, number]> | null;
  distanceM: number | null;
  durationS: number | null;
  trafficAware: boolean;
  isDemo: boolean;
  computedAt: number;
  from: LatLon | null;
}

const mapLeg = (r: Record<string, unknown>): Leg => ({
  id: r.id as string,
  kind: r.kind as Leg["kind"],
  fromStopId: (r.from_stop_id as string) ?? null,
  toStopId: (r.to_stop_id as string) ?? null,
  ok: r.ok as boolean,
  error: (r.error as string) ?? null,
  provider: r.provider as string,
  coordinates: (r.geometry as Array<[number, number]>) ?? null,
  distanceM: (r.distance_m as number) ?? null,
  durationS: (r.duration_s as number) ?? null,
  trafficAware: r.traffic_aware as boolean,
  isDemo: r.is_demo as boolean,
  computedAt: (r.computed_at as Date).getTime(),
  from: r.from_lat != null ? { lat: r.from_lat as number, lon: r.from_lon as number } : null,
});

const legHash = (provider: string, a: LatLon, b: LatLon) =>
  sha256(`${provider}|${a.lat.toFixed(5)},${a.lon.toFixed(5)}|${b.lat.toFixed(5)},${b.lon.toFixed(5)}`);

/**
 * Geplante Autoroute: Abschnitte zwischen BESTÄTIGTEN Parkplatzeinfahrten (Start = Routenstart).
 * Identische Abschnitte werden über einen Hash wiederverwendet, nicht neu gespeichert.
 * Fehlerhafte Abschnitte werden nach 10 Minuten erneut versucht.
 */
export async function plannedLegs(db: Db, project: Project, route: LoadedRoute | null, stops: Stop[], computeMissing = true): Promise<Leg[]> {
  const router = routerFor(project, route);
  const seq = crewSequence(stops);
  const start: LatLon | null = route ? route.stats.start : null;
  const pairs: Array<{ from: LatLon; fromStopId: string | null; to: Stop }> = [];
  let prev: { p: LatLon; id: string | null } | null = start ? { p: start, id: null } : null;
  for (const s of seq) {
    if (prev) pairs.push({ from: prev.p, fromStopId: prev.id, to: s });
    prev = { p: s.parking!, id: s.id };
  }
  const out: Leg[] = [];
  for (const pr of pairs) {
    const h = legHash(router.name, pr.from, pr.to.parking!);
    let row = await db.one<Record<string, unknown>>(`select * from crew_route_legs where project_id=$1 and kind='planned' and inputs_hash=$2`, [project.id, h]);
    const stale = row && !row.ok && Date.now() - (row.computed_at as Date).getTime() > 10 * 60 * 1000;
    if ((!row || stale) && computeMissing) {
      const r = await router.route(pr.from, pr.to.parking!);
      row = await db.one<Record<string, unknown>>(
        `insert into crew_route_legs(project_id, kind, from_stop_id, to_stop_id, inputs_hash, provider, profile, ok, error, geometry, distance_m, duration_s, traffic_aware, is_demo, from_lat, from_lon)
         values ($1,'planned',$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15)
         on conflict (project_id, inputs_hash) where kind='planned' do update set ok=excluded.ok, error=excluded.error, geometry=excluded.geometry,
           distance_m=excluded.distance_m, duration_s=excluded.duration_s, computed_at=now(), from_stop_id=excluded.from_stop_id, to_stop_id=excluded.to_stop_id
         returning *`,
        [
          project.id,
          pr.fromStopId,
          pr.to.id,
          h,
          r.provider,
          r.profile,
          r.ok,
          r.ok ? null : r.error,
          r.ok ? JSON.stringify(r.coordinates) : null,
          r.ok ? r.distanceM : null,
          r.ok ? r.durationS : null,
          r.ok ? r.trafficAware : false,
          r.ok ? r.isDemo : router.isDemo,
          pr.from.lat,
          pr.from.lon,
        ],
      );
    }
    if (row) out.push({ ...mapLeg(row), fromStopId: pr.fromStopId, toStopId: pr.to.id });
  }
  return out;
}

/**
 * Live-Abschnitt Auto → Parkplatz des Zielstopps. Neu berechnet, wenn das Auto sich > 800 m
 * vom letzten Ursprung entfernt hat oder die Berechnung zu alt ist (5 min, mit Verkehr 2 min).
 */
export async function liveLeg(db: Db, project: Project, route: LoadedRoute | null, car: LatLon | null, target: Stop | null, now: number, allowCompute = true): Promise<Leg | null> {
  if (!target?.parking) return null;
  const router = routerFor(project, route);
  const row = await db.one<Record<string, unknown>>(
    `select * from crew_route_legs where project_id=$1 and kind='live' and to_stop_id=$2 order by computed_at desc limit 1`,
    [project.id, target.id],
  );
  const last = row ? mapLeg(row) : null;
  if (!car) return last;
  const maxAge = (router.trafficAware ? 2 : 5) * 60 * 1000;
  // Demo-Zeit: Alter anhand der Simulationsuhr bewerten
  const age = last ? now - last.computedAt : Infinity;
  const moved = last?.from ? haversineM(last.from, car) : Infinity;
  const needs = !last || moved > 800 || age > maxAge || (!last.ok && age > 60 * 1000);
  if (!needs || !allowCompute) return last;
  const r = await router.route(car, target.parking);
  const ins = await db.one<Record<string, unknown>>(
    `insert into crew_route_legs(project_id, kind, to_stop_id, inputs_hash, provider, profile, ok, error, geometry, distance_m, duration_s, traffic_aware, is_demo, from_lat, from_lon, computed_at)
     values ($1,'live',$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15) returning *`,
    [
      project.id,
      target.id,
      legHash(router.name, car, target.parking),
      r.provider,
      r.profile,
      r.ok,
      r.ok ? null : r.error,
      r.ok ? JSON.stringify(r.coordinates) : null,
      r.ok ? r.distanceM : null,
      r.ok ? r.durationS : null,
      r.ok ? r.trafficAware : false,
      r.ok ? r.isDemo : router.isDemo,
      car.lat,
      car.lon,
      new Date(now),
    ],
  );
  // alte Live-Abschnitte aufräumen (nur die letzten 5 je Ziel behalten)
  await db.query(
    `delete from crew_route_legs where project_id=$1 and kind='live' and to_stop_id=$2 and id not in
      (select id from crew_route_legs where project_id=$1 and kind='live' and to_stop_id=$2 order by computed_at desc limit 5)`,
    [project.id, target.id],
  );
  return ins ? mapLeg(ins) : null;
}

/** Restdistanz auf der (berechneten) Autostrecke ab aktueller Autoposition. */
export function remainingOnLeg(leg: Leg, car: LatLon): { remainingM: number; offLegM: number } | null {
  if (!leg.ok || !leg.coordinates || leg.coordinates.length < 2) return null;
  const c = leg.coordinates;
  let best = { i: 0, d: Infinity };
  for (let i = 0; i < c.length; i++) {
    const d = haversineM({ lon: c[i][0], lat: c[i][1] }, car);
    if (d < best.d) best = { i, d };
  }
  let rem = 0;
  for (let i = best.i + 1; i < c.length; i++) rem += haversineM({ lon: c[i - 1][0], lat: c[i - 1][1] }, { lon: c[i][0], lat: c[i][1] });
  return { remainingM: rem, offLegM: best.d };
}
