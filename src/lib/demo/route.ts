/**
 * FIKTIVE DEMO-ROUTE. Ausdrücklich NICHT die reale Fahrer-GPX und nicht befahrbar geprüft.
 * Sie verbindet grob die Orte des Roadbooks mit künstlichen Kurven, damit Distanzen
 * ungefähr den Planungswerten entsprechen. Höhen sind synthetisch.
 */
import { destination, bearingDeg, haversineM, type LatLon } from "@/lib/core/geo";
import { toGpx, type GpxPoint, type GpxWaypoint } from "@/lib/core/gpx";

interface Anchor {
  name: string;
  lat: number;
  lon: number;
  ele: number;
  km: number;
}

export const DEMO_ANCHORS: Anchor[] = [
  { name: "Martina", lat: 46.885, lon: 10.463, ele: 1035, km: 0 },
  { name: "Scuol", lat: 46.797, lon: 10.298, ele: 1290, km: 21 },
  { name: "Zernez", lat: 46.698, lon: 10.093, ele: 1470, km: 43 },
  { name: "La Punt", lat: 46.582, lon: 9.93, ele: 1690, km: 66 },
  { name: "Albulapass", lat: 46.583, lon: 9.838, ele: 2312, km: 75 },
  { name: "Bergün", lat: 46.63, lon: 9.746, ele: 1370, km: 88 },
  { name: "Filisur", lat: 46.673, lon: 9.687, ele: 1030, km: 97 },
  { name: "Tiefencastel", lat: 46.66, lon: 9.578, ele: 850, km: 107 },
  { name: "Thusis", lat: 46.697, lon: 9.44, ele: 720, km: 120 },
  { name: "Versam", lat: 46.79, lon: 9.33, ele: 900, km: 140 },
  { name: "Ilanz", lat: 46.773, lon: 9.205, ele: 700, km: 151 },
  { name: "Disentis", lat: 46.703, lon: 8.853, ele: 1130, km: 182 },
  { name: "Oberalppass", lat: 46.659, lon: 8.671, ele: 2044, km: 202 },
  { name: "Andermatt", lat: 46.635, lon: 8.594, ele: 1440, km: 211 },
  { name: "Realp", lat: 46.598, lon: 8.503, ele: 1540, km: 220 },
  { name: "Furkapass", lat: 46.572, lon: 8.415, ele: 2429, km: 233 },
  { name: "Gletsch", lat: 46.562, lon: 8.361, ele: 1760, km: 243 },
  { name: "Grimselpass", lat: 46.561, lon: 8.337, ele: 2164, km: 250 },
  { name: "Guttannen", lat: 46.655, lon: 8.29, ele: 1060, km: 265 },
  { name: "Innertkirchen", lat: 46.706, lon: 8.229, ele: 625, km: 276 },
  { name: "Meiringen", lat: 46.727, lon: 8.187, ele: 595, km: 282 },
  { name: "Brienz", lat: 46.755, lon: 8.035, ele: 566, km: 308 },
  { name: "Interlaken", lat: 46.686, lon: 7.863, ele: 570, km: 326 },
  { name: "Spiez", lat: 46.688, lon: 7.68, ele: 630, km: 342 },
  { name: "Wimmis", lat: 46.676, lon: 7.639, ele: 630, km: 348 },
  { name: "Boltigen", lat: 46.628, lon: 7.392, ele: 820, km: 369 },
  { name: "Jaunpass", lat: 46.594, lon: 7.335, ele: 1509, km: 377 },
  { name: "Jaun", lat: 46.611, lon: 7.275, ele: 1015, km: 388 },
  { name: "Charmey", lat: 46.619, lon: 7.165, ele: 890, km: 400 },
  { name: "Bulle", lat: 46.619, lon: 7.057, ele: 770, km: 412 },
  { name: "Oron-la-Ville", lat: 46.572, lon: 6.826, ele: 720, km: 432 },
  { name: "Lutry", lat: 46.503, lon: 6.686, ele: 380, km: 448 },
  { name: "Morges", lat: 46.511, lon: 6.498, ele: 380, km: 468 },
  { name: "Versoix", lat: 46.284, lon: 6.163, ele: 380, km: 506 },
  { name: "Ziel (DEMO, FR)", lat: 46.243, lon: 6.025, ele: 430, km: 529.4 },
];

export const DEMO_PASSES = ["Albulapass", "Oberalppass", "Furkapass", "Grimselpass", "Jaunpass"];

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sectionPoints(a: Anchor, b: Anchor, amp: number, phase: number, stepM: number): LatLon[] {
  const straight = haversineM(a, b);
  const n = Math.max(10, Math.round(((b.km - a.km) * 1000) / stepM));
  const br = bearingDeg(a, b);
  const out: LatLon[] = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    const base = destination(a, straight * s, br);
    const env = Math.sin(Math.PI * s);
    const off = amp * env * (Math.sin(2 * Math.PI * (3 * s + phase)) + 0.4 * Math.sin(2 * Math.PI * (7 * s + phase * 2)));
    out.push(destination(base, Math.abs(off), br + (off >= 0 ? 90 : -90)));
  }
  return out;
}

const length = (pts: LatLon[]) => pts.reduce((acc, p, i) => (i ? acc + haversineM(pts[i - 1], p) : 0), 0);

/** Erzeugt deterministisch die Demo-Punkte. Optional mit einer Segmentlücke (Demonstration). */
export function generateDemoSegments(opts: { stepM?: number; gapAtKm?: number | null } = {}): GpxPoint[][] {
  const stepM = opts.stepM ?? 60;
  const rnd = mulberry32(2027);
  const all: Array<LatLon & { ele: number }> = [];
  for (let i = 0; i < DEMO_ANCHORS.length - 1; i++) {
    const a = DEMO_ANCHORS[i];
    const b = DEMO_ANCHORS[i + 1];
    const target = (b.km - a.km) * 1000;
    const phase = rnd();
    let lo = 0;
    let hi = 6000;
    let pts = sectionPoints(a, b, 0, phase, stepM);
    if (length(pts) < target) {
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        pts = sectionPoints(a, b, mid, phase, stepM);
        if (length(pts) < target) lo = mid;
        else hi = mid;
      }
    }
    const isPass = DEMO_PASSES.includes(b.name) || DEMO_PASSES.includes(a.name);
    pts.forEach((p, j) => {
      if (i > 0 && j === 0) return;
      const s = j / (pts.length - 1);
      const ease = isPass ? (DEMO_PASSES.includes(b.name) ? Math.pow(s, 0.9) : 1 - Math.pow(1 - s, 0.9)) : (1 - Math.cos(Math.PI * s)) / 2;
      const rolling = 18 * Math.sin(2 * Math.PI * 4 * s + phase * 6) * Math.sin(Math.PI * s) + 7 * Math.sin(2 * Math.PI * 11 * s);
      all.push({ ...p, ele: a.ele + (b.ele - a.ele) * ease + (isPass ? 0 : rolling) });
    });
  }
  const toPt = (p: LatLon & { ele: number }): GpxPoint => ({ lat: p.lat, lon: p.lon, ele: Math.round(p.ele * 10) / 10, time: null });
  if (opts.gapAtKm == null) return [all.map(toPt)];
  // künstliche Lücke (z. B. Aufzeichnung unterbrochen) – dient der Demonstration der Segmentanzeige
  let cum = 0;
  let cut = -1;
  for (let i = 1; i < all.length; i++) {
    cum += haversineM(all[i - 1], all[i]);
    if (cut < 0 && cum >= opts.gapAtKm * 1000) cut = i;
  }
  return [all.slice(0, cut).map(toPt), all.slice(cut + 2).map(toPt)];
}

export function demoGpx(): string {
  const segs = generateDemoSegments({ gapAtKm: 125 });
  const wpts: GpxWaypoint[] = DEMO_ANCHORS.filter((a) => DEMO_PASSES.includes(a.name)).map((a) => ({ lat: a.lat, lon: a.lon, ele: a.ele, name: `${a.name} (DEMO)`, desc: null, type: "pass" }));
  return toGpx("DEMO – FIKTIVE Route Martina → Genf (NICHT REAL)", segs, wpts, "Künstlich erzeugte Demo-Route. Nicht befahrbar geprüft. Nicht für Navigation verwenden.");
}
