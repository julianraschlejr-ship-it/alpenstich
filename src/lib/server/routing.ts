import { bearingDeg, destination, haversineM, type LatLon } from "@/lib/core/geo";
import type { RouteIndex } from "@/lib/core/route";

/**
 * Austauschbare Routing-Adapter für die AUTOSTRECKE. Ausschliesslich serverseitig –
 * API-Schlüssel verlassen den Server nie.
 * Wichtig: Die Fahrer-GPX wird NIE als Autostrecke verwendet.
 */
export type RouteResult =
  | {
      ok: true;
      provider: string;
      profile: string;
      coordinates: Array<[number, number]>; // [lon, lat]
      distanceM: number;
      durationS: number;
      trafficAware: boolean;
      isDemo: boolean;
    }
  | { ok: false; provider: string; profile: string; error: string };

export interface RoutingAdapter {
  name: string;
  profile: string;
  trafficAware: boolean;
  isDemo: boolean;
  route(from: LatLon, to: LatLon): Promise<RouteResult>;
}

async function fetchJson(url: string, init: RequestInit, timeoutMs = 9000): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}
const fail = (provider: string, profile: string, e: unknown): RouteResult => ({
  ok: false,
  provider,
  profile,
  error: `Routingdienst nicht erreichbar oder Fehler (${e instanceof Error ? e.message : String(e)})`,
});

/** openrouteservice.org – Profil driving-car. Keine Live-Verkehrslage. */
export class OrsAdapter implements RoutingAdapter {
  name = "openrouteservice";
  profile = "driving-car";
  trafficAware = false;
  isDemo = false;
  constructor(private key: string, private base = "https://api.openrouteservice.org") {}
  async route(from: LatLon, to: LatLon): Promise<RouteResult> {
    try {
      const j = (await fetchJson(`${this.base}/v2/directions/${this.profile}/geojson`, {
        method: "POST",
        headers: { Authorization: this.key, "Content-Type": "application/json" },
        body: JSON.stringify({ coordinates: [[from.lon, from.lat], [to.lon, to.lat]] }),
      })) as { features: Array<{ geometry: { coordinates: Array<[number, number]> }; properties: { summary: { distance: number; duration: number } } }> };
      const f = j.features?.[0];
      if (!f) throw new Error("keine Route");
      return { ok: true, provider: this.name, profile: this.profile, coordinates: f.geometry.coordinates, distanceM: f.properties.summary.distance, durationS: f.properties.summary.duration, trafficAware: false, isDemo: false };
    } catch (e) {
      return fail(this.name, this.profile, e);
    }
  }
}

/** OSRM (selbst gehostet oder Anbieter mit Erlaubnis) – Profil driving. */
export class OsrmAdapter implements RoutingAdapter {
  name = "osrm";
  profile = "driving";
  trafficAware = false;
  isDemo = false;
  constructor(private base: string) {}
  async route(from: LatLon, to: LatLon): Promise<RouteResult> {
    try {
      const j = (await fetchJson(
        `${this.base.replace(/\/$/, "")}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`,
        {},
      )) as { routes: Array<{ geometry: { coordinates: Array<[number, number]> }; distance: number; duration: number }> };
      const r = j.routes?.[0];
      if (!r) throw new Error("keine Route");
      return { ok: true, provider: this.name, profile: this.profile, coordinates: r.geometry.coordinates, distanceM: r.distance, durationS: r.duration, trafficAware: false, isDemo: false };
    } catch (e) {
      return fail(this.name, this.profile, e);
    }
  }
}

/** GraphHopper Directions API – Profil car. */
export class GraphHopperAdapter implements RoutingAdapter {
  name = "graphhopper";
  profile = "car";
  trafficAware = false;
  isDemo = false;
  constructor(private key: string) {}
  async route(from: LatLon, to: LatLon): Promise<RouteResult> {
    try {
      const u = `https://graphhopper.com/api/1/route?point=${from.lat},${from.lon}&point=${to.lat},${to.lon}&profile=car&points_encoded=false&key=${encodeURIComponent(this.key)}`;
      const j = (await fetchJson(u, {})) as { paths: Array<{ points: { coordinates: Array<[number, number]> }; distance: number; time: number }> };
      const p = j.paths?.[0];
      if (!p) throw new Error("keine Route");
      return { ok: true, provider: this.name, profile: this.profile, coordinates: p.points.coordinates, distanceM: p.distance, durationS: p.time / 1000, trafficAware: false, isDemo: false };
    } catch (e) {
      return fail(this.name, this.profile, e);
    }
  }
}

/** TomTom Routing API – mit aktueller Verkehrslage (traffic=true). */
export class TomTomAdapter implements RoutingAdapter {
  name = "tomtom";
  profile = "car";
  trafficAware = true;
  isDemo = false;
  constructor(private key: string) {}
  async route(from: LatLon, to: LatLon): Promise<RouteResult> {
    try {
      const u = `https://api.tomtom.com/routing/1/calculateRoute/${from.lat},${from.lon}:${to.lat},${to.lon}/json?traffic=true&travelMode=car&routeType=fastest&key=${encodeURIComponent(this.key)}`;
      const j = (await fetchJson(u, {})) as {
        routes: Array<{ summary: { lengthInMeters: number; travelTimeInSeconds: number }; legs: Array<{ points: Array<{ latitude: number; longitude: number }> }> }>;
      };
      const r = j.routes?.[0];
      if (!r) throw new Error("keine Route");
      const coords = r.legs.flatMap((l) => l.points.map((p) => [p.longitude, p.latitude] as [number, number]));
      return { ok: true, provider: this.name, profile: this.profile, coordinates: coords, distanceM: r.summary.lengthInMeters, durationS: r.summary.travelTimeInSeconds, trafficAware: true, isDemo: false };
    } catch (e) {
      return fail(this.name, this.profile, e);
    }
  }
}

/** Kein Routingdienst konfiguriert: ehrlich scheitern, keine erfundene Fahrzeit. */
export class NoRoutingAdapter implements RoutingAdapter {
  name = "keiner";
  profile = "–";
  trafficAware = false;
  isDemo = false;
  async route(_from?: LatLon, _to?: LatLon): Promise<RouteResult> {
    void _from;
    void _to;
    return { ok: false, provider: this.name, profile: this.profile, error: "Kein Routingdienst konfiguriert (ROUTING_PROVIDER)." };
  }
}

/**
 * DEMO-Router: erzeugt eine SYNTHETISCHE, sichtbar von der Fahrer-GPX abweichende Linie
 * und eine Demo-Fahrzeit (55 km/h). Nur im Demo-Projekt verwendet, überall als DEMO gekennzeichnet.
 */
export class DemoRoutingAdapter implements RoutingAdapter {
  name = "demo";
  profile = "demo-auto";
  trafficAware = false;
  isDemo = true;
  constructor(private rider: RouteIndex, private speedKmh = 55) {}
  async route(from: LatLon, to: LatLon): Promise<RouteResult> {
    const a = this.rider.nearest(from);
    const b = this.rider.nearest(to);
    const coords: Array<[number, number]> = [[from.lon, from.lat]];
    if (a && b && Math.abs(b.m - a.m) > 2000) {
      const m0 = Math.min(a.m, b.m);
      const m1 = Math.max(a.m, b.m);
      // deterministische Abweichung, abhängig vom Abschnitt (stabil für gleiche Ziele)
      const seed = Math.round(m1 / 1000);
      const amp = (seed % 2 === 0 ? 1 : -1) * (700 + ((seed * 7919) % 900));
      const steps = Math.max(8, Math.round((m1 - m0) / 600));
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= steps; i++) {
        const m = m0 + ((m1 - m0) * i) / steps;
        const p = this.rider.pointAt(m);
        const q = this.rider.pointAt(Math.min(this.rider.totalM, m + 300));
        const br = bearingDeg(p, q);
        const off = amp * Math.sin((Math.PI * i) / steps);
        const d = destination(p, Math.abs(off), br + (off >= 0 ? 90 : -90));
        pts.push([d.lon, d.lat]);
      }
      if (a.m > b.m) pts.reverse();
      coords.push(...pts);
    }
    coords.push([to.lon, to.lat]);
    let dist = 0;
    for (let i = 1; i < coords.length; i++)
      dist += haversineM({ lon: coords[i - 1][0], lat: coords[i - 1][1] }, { lon: coords[i][0], lat: coords[i][1] });
    return { ok: true, provider: this.name, profile: this.profile, coordinates: coords, distanceM: dist, durationS: dist / (this.speedKmh / 3.6), trafficAware: false, isDemo: true };
  }
}

export function routingFromEnv(): RoutingAdapter {
  const p = (process.env.ROUTING_PROVIDER ?? "").toLowerCase();
  if (p === "ors" && process.env.ORS_API_KEY) return new OrsAdapter(process.env.ORS_API_KEY, process.env.ORS_BASE_URL);
  if (p === "osrm" && process.env.OSRM_BASE_URL) return new OsrmAdapter(process.env.OSRM_BASE_URL);
  if (p === "graphhopper" && process.env.GRAPHHOPPER_API_KEY) return new GraphHopperAdapter(process.env.GRAPHHOPPER_API_KEY);
  if (p === "tomtom" && process.env.TOMTOM_API_KEY) return new TomTomAdapter(process.env.TOMTOM_API_KEY);
  return new NoRoutingAdapter();
}

export { navLinks } from "@/lib/core/nav";
