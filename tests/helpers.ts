import { destination, type LatLon } from "@/lib/core/geo";
import { toGpx, type GpxPoint } from "@/lib/core/gpx";

/** Gerade Linie ab Startpunkt in Richtung bearing, Punkte alle stepM, mit Höhenverlauf. */
export function line(start: LatLon, bearing: number, lengthM: number, stepM = 100, ele: (m: number) => number | null = () => 500): GpxPoint[] {
  const out: GpxPoint[] = [];
  for (let m = 0; m <= lengthM + 0.1; m += stepM) {
    const p = destination(start, m, bearing);
    out.push({ lat: p.lat, lon: p.lon, ele: ele(m), time: null });
  }
  return out;
}

/** Strecke mit Schleife: 5 km nach Osten, 2 km Nord, 5 km zurück nach Westen (parallel, 2 km Abstand) … */
export function hairpin(): GpxPoint[] {
  const a = line({ lat: 46.5, lon: 8.0 }, 90, 5000);
  const b = line({ lat: a[a.length - 1].lat, lon: a[a.length - 1].lon }, 0, 300).slice(1);
  const c = line({ lat: b[b.length - 1].lat, lon: b[b.length - 1].lon }, 270, 5000).slice(1);
  return [...a, ...b, ...c];
}

export function gpxOf(segments: GpxPoint[][], wpts: Array<{ lat: number; lon: number; name: string }> = []) {
  return toGpx("Test", segments, wpts.map((w) => ({ ...w, ele: null, desc: null, type: null })));
}
