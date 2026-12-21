/**
 * Geodätische Grundfunktionen. Alle Distanzen in METERN.
 * Gradkoordinaten werden nie direkt als Distanz verwendet: für kurze Strecken
 * wird lokal äquirektangulär in Meter projiziert, für Distanzen Haversine.
 */
export const EARTH_RADIUS_M = 6371008.8;

export interface LatLon {
  lat: number;
  lon: number;
}

const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function isValidLatLon(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(lat === 0 && lon === 0)
  );
}

/** Grosskreisdistanz in Metern. */
export function haversineM(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Anfangskurs in Grad (0 = Nord, 90 = Ost). */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Punkt in gegebener Distanz (m) und Richtung (Grad). */
export function destination(p: LatLon, distM: number, bearing: number): LatLon {
  const d = distM / EARTH_RADIUS_M;
  const br = toRad(bearing);
  const lat1 = toRad(p.lat);
  const lon1 = toRad(p.lon);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lon2 =
    lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lon: ((toDeg(lon2) + 540) % 360) - 180 };
}

/** Lokale Projektion in Meter relativ zu einem Referenzpunkt (für kurze Distanzen genau genug). */
export function toLocalM(ref: LatLon, p: LatLon): { x: number; y: number } {
  const x = toRad(p.lon - ref.lon) * Math.cos(toRad((p.lat + ref.lat) / 2)) * EARTH_RADIUS_M;
  const y = toRad(p.lat - ref.lat) * EARTH_RADIUS_M;
  return { x, y };
}

export interface SegmentProjection {
  /** Anteil 0..1 entlang Segment a→b */
  t: number;
  /** Abstand Punkt → Segment in Metern */
  distM: number;
  point: LatLon;
}

/** Projiziert p auf das Segment a→b (lokal metrisch). */
export function projectOnSegment(p: LatLon, a: LatLon, b: LatLon): SegmentProjection {
  const B = toLocalM(a, b);
  const P = toLocalM(a, p);
  const len2 = B.x * B.x + B.y * B.y;
  let t = len2 === 0 ? 0 : (P.x * B.x + P.y * B.y) / len2;
  t = Math.max(0, Math.min(1, t));
  const point = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
  const dx = P.x - B.x * t;
  const dy = P.y - B.y * t;
  return { t, distM: Math.sqrt(dx * dx + dy * dy), point };
}

/** Kumulative Distanzen (m) entlang einer Punktfolge. */
export function cumulativeDistances(points: LatLon[]): number[] {
  const out = new Array<number>(points.length);
  let acc = 0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) acc += haversineM(points[i - 1], points[i]);
    out[i] = acc;
  }
  return out;
}

export function polylineLengthM(points: LatLon[]): number {
  let acc = 0;
  for (let i = 1; i < points.length; i++) acc += haversineM(points[i - 1], points[i]);
  return acc;
}

/**
 * Douglas-Peucker-Vereinfachung in Metern. Gibt die behaltenen Indizes zurück.
 * Nur für die DARSTELLUNG; Berechnungen nutzen immer die Originalpunkte.
 */
export function simplifyIndices(points: LatLon[], toleranceM: number): number[] {
  const n = points.length;
  if (n <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = projectOnSegment(points[i], points[s], points[e]).distM;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > toleranceM && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

export function formatCoord(p: LatLon, digits = 5): string {
  return `${p.lat.toFixed(digits)}, ${p.lon.toFixed(digits)}`;
}
