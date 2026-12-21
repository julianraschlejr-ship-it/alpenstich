import { haversineM, projectOnSegment, type LatLon } from "./geo";
import type { PackedPoint } from "./gpx";

/** Laufzeit-Hilfsobjekt über den kompakten Routenpunkten. */
export class RouteIndex {
  readonly points: PackedPoint[];
  readonly totalM: number;
  private grid = new Map<string, number[]>();
  private static CELL = 0.01; // ~1.1 km in Breite, ~0.75 km in Länge in den Alpen

  constructor(points: PackedPoint[]) {
    this.points = points;
    this.totalM = points.length ? points[points.length - 1][4] : 0;
    for (let i = 0; i < points.length - 1; i++) {
      if (points[i][3] !== points[i + 1][3]) continue; // keine Segmente über Lücken
      const keys = new Set([this.key(points[i][0], points[i][1]), this.key(points[i + 1][0], points[i + 1][1])]);
      for (const k of keys) {
        const arr = this.grid.get(k) ?? [];
        arr.push(i);
        this.grid.set(k, arr);
      }
    }
  }

  private key(lat: number, lon: number) {
    return `${Math.floor(lat / RouteIndex.CELL)}:${Math.floor(lon / RouteIndex.CELL)}`;
  }

  /** Alle Segmentindizes in Zellen um p (Radius in Zellen). */
  private nearbySegments(p: LatLon, radiusCells: number): number[] {
    const cy = Math.floor(p.lat / RouteIndex.CELL);
    const cx = Math.floor(p.lon / RouteIndex.CELL);
    const out = new Set<number>();
    for (let dy = -radiusCells; dy <= radiusCells; dy++)
      for (let dx = -radiusCells; dx <= radiusCells; dx++) {
        const arr = this.grid.get(`${cy + dy}:${cx + dx}`);
        if (arr) for (const i of arr) out.add(i);
      }
    return [...out].sort((a, b) => a - b);
  }

  /**
   * Alle plausiblen Projektionen von p auf die Route innerhalb maxDistM.
   * Zusammenhängende Segmentläufe werden zu je einem Kandidaten zusammengefasst
   * (wichtig für Schleifen und parallele Abschnitte).
   */
  candidates(p: LatLon, maxDistM: number): Array<{ m: number; distM: number; point: LatLon; segIndex: number }> {
    const radius = Math.max(1, Math.ceil(maxDistM / 700));
    const segs = this.nearbySegments(p, radius);
    const runs: Array<{ m: number; distM: number; point: LatLon; segIndex: number }> = [];
    let lastIdx = -10;
    let cur: { m: number; distM: number; point: LatLon; segIndex: number } | null = null;
    for (const i of segs) {
      const a = this.points[i];
      const b = this.points[i + 1];
      const pr = projectOnSegment(p, { lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });
      if (pr.distM > maxDistM) {
        continue;
      }
      const m = a[4] + (b[4] - a[4]) * pr.t;
      const contiguous = cur && i - lastIdx <= 3 && Math.abs(m - cur.m) < 400;
      if (!contiguous) {
        if (cur) runs.push(cur);
        cur = { m, distM: pr.distM, point: pr.point, segIndex: i };
      } else if (cur && pr.distM < cur.distM) {
        cur = { m, distM: pr.distM, point: pr.point, segIndex: i };
      }
      lastIdx = i;
    }
    if (cur) runs.push(cur);
    return runs.sort((x, y) => x.distM - y.distM);
  }

  /** Nächste Projektion (beliebige Distanz). Fällt bei weit entfernten Punkten auf Vollsuche zurück. */
  nearest(p: LatLon): { m: number; distM: number; point: LatLon } | null {
    const c = this.candidates(p, 3000);
    if (c.length) return c[0];
    let best: { m: number; distM: number; point: LatLon } | null = null;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      if (a[3] !== b[3]) continue;
      const pr = projectOnSegment(p, { lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });
      if (!best || pr.distM < best.distM) best = { m: a[4] + (b[4] - a[4]) * pr.t, distM: pr.distM, point: pr.point };
    }
    return best;
  }

  private idxAt(m: number): number {
    let lo = 0;
    let hi = this.points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.points[mid][4] <= m) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Punkt bei Distanz m (Meter) entlang der Route. */
  pointAt(m: number): LatLon & { ele: number | null } {
    const mm = Math.max(0, Math.min(this.totalM, m));
    const i = this.idxAt(mm);
    const a = this.points[i];
    const b = this.points[Math.min(i + 1, this.points.length - 1)];
    const span = b[4] - a[4];
    const t = span > 0 ? (mm - a[4]) / span : 0;
    const ele = a[2] != null && b[2] != null ? a[2] + (b[2] - a[2]) * t : a[2];
    return { lat: a[0] + (b[0] - a[0]) * t, lon: a[1] + (b[1] - a[1]) * t, ele };
  }

  eleAt(m: number): number | null {
    return this.pointAt(m).ele;
  }

  /** Ausschnitt [fromM, toM] als Koordinatenliste [lon, lat]. */
  slice(fromM: number, toM: number): Array<[number, number]> {
    const a = Math.max(0, Math.min(fromM, toM));
    const b = Math.min(this.totalM, Math.max(fromM, toM));
    const out: Array<[number, number]> = [];
    const s = this.pointAt(a);
    out.push([s.lon, s.lat]);
    for (let i = this.idxAt(a) + 1; i < this.points.length && this.points[i][4] < b; i++)
      out.push([this.points[i][1], this.points[i][0]]);
    const e = this.pointAt(b);
    out.push([e.lon, e.lat]);
    return out;
  }

  /** Höhenmeter (Anstieg) zwischen zwei Distanzen, mit Hysterese. */
  gainBetween(fromM: number, toM: number, thresholdM = 4): number {
    let gain = 0;
    let ref: number | null = null;
    for (let i = this.idxAt(fromM); i < this.points.length && this.points[i][4] <= toM; i++) {
      const e = this.points[i][2];
      if (e == null) continue;
      if (ref == null) ref = e;
      else if (e - ref >= thresholdM) {
        gain += e - ref;
        ref = e;
      } else if (ref - e >= thresholdM) ref = e;
    }
    return gain;
  }

  /** Teilt die Route in gleichmässige Abschnitte (für ETA-Modell). */
  chunks(chunkM = 1000): Array<{ fromM: number; toM: number; gainM: number; lossM: number; grade: number }> {
    const out = [];
    for (let s = 0; s < this.totalM; s += chunkM) {
      const e = Math.min(this.totalM, s + chunkM);
      const e0 = this.eleAt(s);
      const e1 = this.eleAt(e);
      const d = e0 != null && e1 != null ? e1 - e0 : 0;
      out.push({ fromM: s, toM: e, gainM: Math.max(0, d), lossM: Math.max(0, -d), grade: d / Math.max(1, e - s) });
    }
    return out;
  }

  airDistanceM(a: LatLon, b: LatLon) {
    return haversineM(a, b);
  }
}
