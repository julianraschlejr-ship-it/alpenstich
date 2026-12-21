/// <reference types="geojson" />
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { haversineM, isValidLatLon, simplifyIndices, type LatLon } from "./geo";

export const GPX_MAX_BYTES = 30 * 1024 * 1024; // 30 MB – grössere Dateien werden abgelehnt
export const GPX_WARN_POINTS = 200_000;
export const GPX_MAX_POINTS = 1_000_000;

export class GpxError extends Error {
  constructor(
    public code:
      | "empty"
      | "too_large"
      | "not_xml"
      | "not_gpx"
      | "no_points"
      | "too_many_points"
      | "too_many_invalid",
    message: string,
  ) {
    super(message);
  }
}

export interface GpxPoint {
  lat: number;
  lon: number;
  ele: number | null;
  time: string | null;
}
export interface GpxWaypoint {
  lat: number;
  lon: number;
  ele: number | null;
  name: string | null;
  desc: string | null;
  type: string | null;
}
export interface ParsedGpx {
  name: string | null;
  /** Jedes Element ist ein Tracksegment (trkseg) bzw. eine Route (rte). */
  segments: GpxPoint[][];
  trackCount: number;
  waypoints: GpxWaypoint[];
  invalidPoints: number;
  warnings: string[];
}

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};
const text = (v: unknown): string | null => {
  if (v == null) return null;
  if (typeof v === "object" && v !== null && "#text" in (v as Record<string, unknown>))
    return String((v as Record<string, unknown>)["#text"]);
  const s = String(v).trim();
  return s.length ? s : null;
};

/** Liest eine GPX-Datei (Text). Validiert Grösse, XML, Wurzelelement und Koordinaten. */
export function parseGpx(xml: string, byteLength = Buffer.byteLength(xml)): ParsedGpx {
  if (!xml || !xml.trim()) throw new GpxError("empty", "Die Datei ist leer.");
  if (byteLength > GPX_MAX_BYTES)
    throw new GpxError(
      "too_large",
      `Die Datei ist ${(byteLength / 1024 / 1024).toFixed(1)} MB gross (Maximum ${GPX_MAX_BYTES / 1024 / 1024} MB).`,
    );
  const trimmed = xml.replace(/^\uFEFF/, "").trimStart();
  if (!trimmed.startsWith("<")) throw new GpxError("not_xml", "Die Datei ist kein XML (GPX erwartet).");
  const valid = XMLValidator.validate(trimmed);
  if (valid !== true) {
    throw new GpxError(
      "not_xml",
      `Fehlerhaftes XML in Zeile ${valid.err.line}: ${valid.err.msg}`,
    );
  }
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@",
    removeNSPrefix: true,
    parseTagValue: false,
    processEntities: true,
    isArray: (name) => ["trk", "trkseg", "trkpt", "wpt", "rte", "rtept"].includes(name),
  });
  const doc = parser.parse(trimmed) as Record<string, unknown>;
  if (!("gpx" in doc)) throw new GpxError("not_gpx", "Kein <gpx>-Wurzelelement gefunden.");
  // leeres <gpx></gpx> liefert einen Leerstring → als Datei ohne Punkte behandeln
  const gpx = (typeof doc.gpx === "object" && doc.gpx ? doc.gpx : {}) as Record<string, unknown>;
  if (typeof gpx !== "object") throw new GpxError("not_gpx", "Kein <gpx>-Wurzelelement gefunden.");

  const warnings: string[] = [];
  let invalid = 0;
  let total = 0;
  const readPt = (p: Record<string, unknown>): GpxPoint | null => {
    total++;
    const lat = num(p["@lat"]);
    const lon = num(p["@lon"]);
    if (lat == null || lon == null || !isValidLatLon(lat, lon)) {
      invalid++;
      return null;
    }
    return { lat, lon, ele: num(text(p.ele)), time: text(p.time) };
  };

  const segments: GpxPoint[][] = [];
  const trks = asArray(gpx.trk as Record<string, unknown>[]);
  for (const trk of trks) {
    for (const seg of asArray(trk.trkseg as Record<string, unknown>[])) {
      const pts = asArray(seg.trkpt as Record<string, unknown>[])
        .map(readPt)
        .filter((p): p is GpxPoint => p !== null);
      if (pts.length >= 2) segments.push(pts);
      else if (pts.length === 1) warnings.push("Ein Tracksegment mit nur einem Punkt wurde ignoriert.");
    }
  }
  const rtes = asArray(gpx.rte as Record<string, unknown>[]);
  if (segments.length === 0 && rtes.length) {
    warnings.push("Keine Tracks gefunden – Route (<rte>) wird als Track verwendet.");
    for (const rte of rtes) {
      const pts = asArray(rte.rtept as Record<string, unknown>[])
        .map(readPt)
        .filter((p): p is GpxPoint => p !== null);
      if (pts.length >= 2) segments.push(pts);
    }
  }
  const waypoints: GpxWaypoint[] = [];
  for (const w of asArray(gpx.wpt as Record<string, unknown>[])) {
    const p = readPt(w);
    if (p)
      waypoints.push({ lat: p.lat, lon: p.lon, ele: p.ele, name: text(w.name), desc: text(w.desc), type: text(w.type) });
  }
  if (total > GPX_MAX_POINTS) throw new GpxError("too_many_points", `Zu viele Punkte (${total}).`);
  if (total > GPX_WARN_POINTS) warnings.push(`Sehr viele Punkte (${total}). Darstellung wird vereinfacht.`);
  if (segments.length === 0) throw new GpxError("no_points", "Die GPX enthält keinen Track mit mindestens zwei gültigen Punkten.");
  if (invalid > 0) {
    if (invalid / Math.max(1, total) > 0.05)
      throw new GpxError("too_many_invalid", `${invalid} von ${total} Punkten haben ungültige Koordinaten.`);
    warnings.push(`${invalid} Punkte mit ungültigen Koordinaten wurden verworfen.`);
  }
  if (segments.length > 1)
    warnings.push(`Die GPX hat ${segments.length} Tracksegmente – Lücken werden angezeigt und nicht verbunden.`);
  const metaName = text((gpx.metadata as Record<string, unknown> | undefined)?.name);
  const trkName = trks.length ? text(trks[0].name) : null;
  return { name: metaName ?? trkName, segments, trackCount: trks.length, waypoints, invalidPoints: invalid, warnings };
}

/* ------------------------------------------------------------------ */
/* Abgeleitetes Routenmodell                                           */
/* ------------------------------------------------------------------ */

/** Kompakte Speicherform: [lat, lon, ele|null, segmentIndex, kumulierteDistanzM] */
export type PackedPoint = [number, number, number | null, number, number];

export interface RouteGap {
  segmentBefore: number;
  atM: number;
  straightM: number;
  from: LatLon;
  to: LatLon;
}
export interface RouteStats {
  totalM: number;
  gainM: number | null;
  lossM: number | null;
  maxEle: number | null;
  minEle: number | null;
  pointCount: number;
  segmentCount: number;
  gaps: RouteGap[];
  hasElevation: boolean;
  start: LatLon;
  end: LatLon;
  bbox: [number, number, number, number]; // minLon, minLat, maxLon, maxLat
}

export interface RouteModel {
  points: PackedPoint[];
  stats: RouteStats;
}

/**
 * Baut aus der geparsten GPX das Routenmodell. Die Renn-Distanz summiert nur
 * die Segmente; Lücken zwischen Segmenten werden NICHT als Gerade gezählt,
 * sondern separat ausgewiesen.
 */
export function buildRouteModel(parsed: Pick<ParsedGpx, "segments">, eleThresholdM = 4): RouteModel {
  const pts: PackedPoint[] = [];
  const gaps: RouteGap[] = [];
  let cum = 0;
  let eleCount = 0;
  let gain = 0;
  let loss = 0;
  let maxEle = -Infinity;
  let minEle = Infinity;
  parsed.segments.forEach((seg, si) => {
    if (si > 0 && pts.length) {
      const last = pts[pts.length - 1];
      const from = { lat: last[0], lon: last[1] };
      const to = { lat: seg[0].lat, lon: seg[0].lon };
      gaps.push({ segmentBefore: si - 1, atM: cum, straightM: haversineM(from, to), from, to });
    }
    let refEle: number | null = null; // Hysterese-Referenz pro Segment
    for (let i = 0; i < seg.length; i++) {
      const p = seg[i];
      if (i > 0) cum += haversineM(seg[i - 1], p);
      if (p.ele != null) {
        eleCount++;
        maxEle = Math.max(maxEle, p.ele);
        minEle = Math.min(minEle, p.ele);
        if (refEle == null) refEle = p.ele;
        else if (p.ele - refEle >= eleThresholdM) {
          gain += p.ele - refEle;
          refEle = p.ele;
        } else if (refEle - p.ele >= eleThresholdM) {
          loss += refEle - p.ele;
          refEle = p.ele;
        }
      }
      pts.push([p.lat, p.lon, p.ele, si, Math.round(cum * 10) / 10]);
    }
  });
  const hasElevation = eleCount > pts.length * 0.8;
  let minLon = Infinity,
    minLat = Infinity,
    maxLon = -Infinity,
    maxLat = -Infinity;
  for (const p of pts) {
    minLat = Math.min(minLat, p[0]);
    maxLat = Math.max(maxLat, p[0]);
    minLon = Math.min(minLon, p[1]);
    maxLon = Math.max(maxLon, p[1]);
  }
  return {
    points: pts,
    stats: {
      totalM: cum,
      gainM: hasElevation ? Math.round(gain) : null,
      lossM: hasElevation ? Math.round(loss) : null,
      maxEle: hasElevation ? maxEle : null,
      minEle: hasElevation ? minEle : null,
      pointCount: pts.length,
      segmentCount: parsed.segments.length,
      gaps,
      hasElevation,
      start: { lat: pts[0][0], lon: pts[0][1] },
      end: { lat: pts[pts.length - 1][0], lon: pts[pts.length - 1][1] },
      bbox: [minLon, minLat, maxLon, maxLat],
    },
  };
}

/** Vereinfachte Darstellung als GeoJSON-MultiLineString (je Segment eine Linie). */
export function displayGeometry(model: RouteModel, toleranceM = 8): GeoJSON.MultiLineString {
  const bySeg = new Map<number, PackedPoint[]>();
  for (const p of model.points) {
    const arr = bySeg.get(p[3]) ?? [];
    arr.push(p);
    bySeg.set(p[3], arr);
  }
  const coordinates: number[][][] = [];
  for (const seg of bySeg.values()) {
    const ll = seg.map((p) => ({ lat: p[0], lon: p[1] }));
    const idx = simplifyIndices(ll, toleranceM);
    coordinates.push(idx.map((i) => [round6(seg[i][1]), round6(seg[i][0])]));
  }
  return { type: "MultiLineString", coordinates };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Höhenprofil, gleichmässig abgetastet (für UI). [km, ele] */
export function elevationProfile(model: RouteModel, samples = 500): Array<[number, number]> {
  if (!model.stats.hasElevation) return [];
  const total = model.stats.totalM;
  const out: Array<[number, number]> = [];
  let j = 0;
  for (let s = 0; s <= samples; s++) {
    const target = (total * s) / samples;
    while (j < model.points.length - 1 && model.points[j + 1][4] < target) j++;
    const a = model.points[j];
    const b = model.points[Math.min(j + 1, model.points.length - 1)];
    const ea = a[2] ?? b[2] ?? 0;
    const eb = b[2] ?? ea;
    const span = b[4] - a[4];
    const t = span > 0 ? (target - a[4]) / span : 0;
    out.push([Math.round(target) / 1000, Math.round(ea + (eb - ea) * Math.max(0, Math.min(1, t)))]);
  }
  return out;
}

/** Serialisiert Segmente als GPX 1.1 (für Demo-Datei und Tests). */
export function toGpx(name: string, segments: GpxPoint[][], waypoints: GpxWaypoint[] = [], desc = ""): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<gpx version="1.1" creator="Alpenstich Race Control" xmlns="http://www.topografix.com/GPX/1/1">');
  lines.push(`  <metadata><name>${esc(name)}</name>${desc ? `<desc>${esc(desc)}</desc>` : ""}</metadata>`);
  for (const w of waypoints)
    lines.push(
      `  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}">${w.ele != null ? `<ele>${w.ele.toFixed(1)}</ele>` : ""}<name>${esc(w.name ?? "")}</name>${w.type ? `<type>${esc(w.type)}</type>` : ""}</wpt>`,
    );
  lines.push(`  <trk><name>${esc(name)}</name>`);
  for (const seg of segments) {
    lines.push("    <trkseg>");
    for (const p of seg)
      lines.push(
        `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : ""}${p.time ? `<time>${p.time}</time>` : ""}</trkpt>`,
      );
    lines.push("    </trkseg>");
  }
  lines.push("  </trk>");
  lines.push("</gpx>");
  return lines.join("\n");
}
