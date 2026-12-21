import { describe, expect, it } from "vitest";
import { buildRouteModel, displayGeometry, elevationProfile, GpxError, parseGpx } from "@/lib/core/gpx";
import { RouteIndex } from "@/lib/core/route";
import { matchProgress, type ProgressState } from "@/lib/core/progress";
import { assessFix, liveStatus, type FixContext } from "@/lib/core/tracking";
import { assessCrew, DEFAULT_RIDER_PARAMS, makeEtaFn, riderEta, type EtaInput } from "@/lib/core/eta";
import { buildPackage, DEFAULT_TARGETS, sectionNeed } from "@/lib/core/fuel";
import { alternativeAfter, canConfirm, nextStop, validateTransition, type StopLike } from "@/lib/core/stops";
import { can, canReportForDevice, membershipActive } from "@/lib/core/permissions";
import { deliveryState } from "@/lib/core/messages";
import { dayOffset, formatAge, formatEta } from "@/lib/core/time";
import { destination, haversineM } from "@/lib/core/geo";
import { gpxOf, hairpin, line } from "./helpers";

const routeFrom = (segs: Parameters<typeof gpxOf>[0]) => {
  const parsed = parseGpx(gpxOf(segs));
  const model = buildRouteModel(parsed);
  return { parsed, model, idx: new RouteIndex(model.points) };
};

/* ------------------------------------------------------------------ */
describe("GPX-Import", () => {
  it("liest Tracks, Höhen und erzeugt ein Höhenprofil", () => {
    const seg = line({ lat: 46.6, lon: 9.0 }, 90, 10000, 100, (m) => 1000 + m / 20); // 500 Hm auf 10 km
    const { model } = routeFrom([seg]);
    expect(model.stats.totalM).toBeGreaterThan(9950);
    expect(model.stats.totalM).toBeLessThan(10050);
    expect(model.stats.hasElevation).toBe(true);
    expect(model.stats.gainM!).toBeGreaterThan(480);
    expect(model.stats.gainM!).toBeLessThan(520);
    const prof = elevationProfile(model, 50);
    expect(prof.length).toBeGreaterThan(10);
    expect(prof[0][1]).toBeCloseTo(1000, 0);
    expect(prof[prof.length - 1][1]).toBeCloseTo(1500, -1);
  });

  it("verbindet mehrere Segmente NICHT mit einer Geraden, sondern weist die Lücke aus", () => {
    const a = line({ lat: 46.6, lon: 9.0 }, 90, 5000);
    const gapStart = destination({ lat: a[a.length - 1].lat, lon: a[a.length - 1].lon }, 3000, 90);
    const b = line(gapStart, 90, 5000);
    const { model } = routeFrom([a, b]);
    expect(model.stats.segmentCount).toBe(2);
    expect(model.stats.gaps).toHaveLength(1);
    expect(model.stats.gaps[0].straightM).toBeGreaterThan(2900);
    // Renn-Distanz = nur Segmente (≈ 10 km), nicht 13 km
    expect(model.stats.totalM).toBeLessThan(10100);
    const geo = displayGeometry(model);
    expect(geo.type).toBe("MultiLineString");
    expect(geo.coordinates).toHaveLength(2);
  });

  it("liest Wegpunkte und <rte> als Fallback", () => {
    const xml = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
      <wpt lat="46.6" lon="9.0"><name>Pass</name></wpt>
      <rte><rtept lat="46.6" lon="9.0"/><rtept lat="46.61" lon="9.0"/><rtept lat="46.62" lon="9.0"/></rte></gpx>`;
    const p = parseGpx(xml);
    expect(p.segments).toHaveLength(1);
    expect(p.waypoints[0].name).toBe("Pass");
  });

  it("lehnt kaputte Dateien mit verständlichem Fehlercode ab", () => {
    const code = (xml: string) => {
      try {
        parseGpx(xml);
        return "ok";
      } catch (e) {
        return (e as GpxError).code;
      }
    };
    expect(code("")).toBe("empty");
    expect(code("<gpx><trk>")).toBe("not_xml");
    expect(code(`<?xml version="1.0"?><kml></kml>`)).toBe("not_gpx");
    expect(code(`<?xml version="1.0"?><gpx></gpx>`)).toBe("no_points");
    const bad = Array.from({ length: 20 }, (_, i) => `<trkpt lat="${i < 5 ? 999 : 46.6}" lon="9.${i}"/>`).join("");
    expect(code(`<?xml version="1.0"?><gpx><trk><trkseg>${bad}</trkseg></trk></gpx>`)).toBe("too_many_invalid");
  });
});

/* ------------------------------------------------------------------ */
describe("Fortschritt entlang GPX (Map-Matching)", () => {
  const { idx } = routeFrom([hairpin()]);
  const t0 = Date.parse("2027-07-10T04:00:00Z");
  const at = (m: number) => idx.pointAt(m);
  const step = (prev: ProgressState | null, m: number, s: number, extra: Partial<{ lat: number; lon: number; acc: number }> = {}) => {
    const p = at(m);
    return matchProgress(idx, prev, { lat: extra.lat ?? p.lat, lon: extra.lon ?? p.lon, at: t0 + s * 1000, accuracyM: extra.acc ?? 10 });
  };

  it("Distanz entlang Route ≠ Luftlinie (Schleife)", () => {
    const start = at(0);
    const near = at(10200); // fast zurück am Start
    expect(idx.totalM).toBeGreaterThan(10200);
    expect(haversineM(start, near)).toBeLessThan(800);
    let s = step(null, 0, 0);
    let i = 1;
    for (let m = 500; m <= 10000; m += 500, i++) s = step(s, m, i * 60);
    s = step(s, 10200, i * 60);
    expect(s.state).toBe("ok");
    expect(s.m).toBeCloseTo(10200, -1); // entlang Route, obwohl Luftlinie zum Start < 800 m
  });

  it("bleibt bei parallelem Rückweg auf dem richtigen Abschnitt (kein Sprung)", () => {
    let s = step(null, 0, 0);
    for (let m = 500, i = 1; m <= 4000; m += 500, i++) s = step(s, m, i * 60);
    expect(s.m).toBeGreaterThan(3900);
    expect(s.m).toBeLessThan(4100);
    // Rückweg liegt 300 m parallel; ein Fix exakt dort würde km ~6300 entsprechen – darf nicht übernommen werden
    const parallel = at(5300 + (5000 - 4100));
    s = matchProgress(idx, s, { lat: parallel.lat, lon: parallel.lon, at: t0 + 9 * 60000, accuracyM: 10 });
    expect(s.m).toBeLessThan(4600);
  });

  it("ignoriert einzelne Ausreisser und friert bei schlechter Genauigkeit ein", () => {
    let s = step(null, 0, 0);
    s = step(s, 1000, 120);
    const outlier = destination(at(1100), 3000, 0);
    const s2 = matchProgress(idx, s, { ...outlier, at: t0 + 140000, accuracyM: 10 });
    expect(s2.m).toBe(s.m);
    expect(["abseits", "unplausibel"]).toContain(s2.state);
    const s3 = step(s2, 1300, 160, { acc: 400 });
    expect(s3.state).toBe("ungenau");
    expect(s3.m).toBe(s.m);
  });

  it("Spätere Nachträge (ältere Zeit) verändern den Fortschritt nicht", () => {
    let s = step(null, 0, 0);
    s = step(s, 2000, 300);
    const late = step(s, 1500, 200);
    expect(late).toEqual(s);
  });

  it("schlägt nach mehreren konsistenten Abweichungen nur einen Resync vor", () => {
    let s = step(null, 0, 0);
    s = step(s, 500, 60);
    // Telefon war lange aus: Fahrer ist nun bei km 9 (ausserhalb des Plausibilitätsfensters für 60 s)
    s = step(s, 6800, 120);
    s = step(s, 6850, 130);
    s = step(s, 6900, 140);
    expect(s.state).toBe("resync");
    expect(s.m).toBeLessThan(1000); // nicht automatisch übernommen
    expect(s.suggestedM!).toBeGreaterThan(6800);
  });
});

/* ------------------------------------------------------------------ */
describe("GPS-Meldungen: Verspätung, Duplikate, Sprünge, Status", () => {
  const now = Date.parse("2027-07-10T08:00:00Z");
  const base: FixContext = { latest: null, sameTimeExists: false, neighbourBefore: null, recentRejectedJumps: [] };
  const p0 = { lat: 46.6, lon: 9.0 };

  it("verspätete Meldung wird historisch einsortiert, verschiebt aber 'jetzt' nicht zurück", () => {
    const latest = { ...p0, deviceTime: now - 10_000, receivedAt: now - 9_000, accuracyM: 10 };
    const v = assessFix("rider", { ...destination(p0, 200, 270), deviceTime: now - 60_000, accuracyM: 10 }, now, { ...base, latest, neighbourBefore: null });
    expect(v.accept).toBe(true);
    expect(v.updatesLatest).toBe(false);
    expect(v.flags).toContain("late");
  });

  it("Nachtrag aus einem Funkloch (> 10 min alt) wird als backfill markiert", () => {
    const v = assessFix("rider", { ...p0, deviceTime: now - 20 * 60_000 }, now, base);
    expect(v.flags).toContain("backfill");
  });

  it("Duplikate und ungültige Koordinaten werden verworfen", () => {
    expect(assessFix("rider", { ...p0, deviceTime: now }, now, { ...base, sameTimeExists: true }).flags).toEqual(["duplicate"]);
    expect(assessFix("rider", { lat: 0, lon: 0, deviceTime: now }, now, base).accept).toBe(false);
    expect(assessFix("rider", { lat: 91, lon: 9, deviceTime: now }, now, base).accept).toBe(false);
  });

  it("unrealistischer Sprung wird verworfen; Gerätezeit in der Zukunft wird korrigiert", () => {
    const prev = { ...p0, deviceTime: now - 30_000, receivedAt: now - 29_000, accuracyM: 10 };
    const far = destination(p0, 20_000, 90);
    const v = assessFix("rider", { ...far, deviceTime: now, accuracyM: 10 }, now, { ...base, latest: prev, neighbourBefore: prev });
    expect(v.accept).toBe(false);
    expect(v.flags).toContain("jump");
    const f = assessFix("vehicle", { ...p0, deviceTime: now + 3_600_000 }, now, base);
    expect(f.flags).toContain("future_clock");
    expect(f.effectiveTime).toBe(now);
  });

  it("Live-Status: LIVE ≤ 2 min, VERZÖGERT ≤ 5 min, danach OFFLINE (konfigurierbar)", () => {
    expect(liveStatus(now - 30_000, now)).toBe("LIVE");
    expect(liveStatus(now - 150_000, now)).toBe("VERZÖGERT");
    expect(liveStatus(now - 301_000, now)).toBe("OFFLINE");
    expect(liveStatus(null, now)).toBe("UNBEKANNT");
    expect(liveStatus(now - 30_000, now, { delayedAfterS: 10, offlineAfterS: 20 })).toBe("OFFLINE");
    expect(liveStatus(now - 30_000, now, undefined, false)).toBe("UNBEKANNT");
  });
});

/* ------------------------------------------------------------------ */
describe("ETA und Crew-Puffer", () => {
  const flat = line({ lat: 46.6, lon: 7.0 }, 90, 60_000, 200, () => 500);
  const climb = line({ lat: 46.6, lon: 7.0 }, 90, 60_000, 200, (m) => 500 + m / 30); // 2000 Hm
  const mk = (segs: typeof flat) => new RouteIndex(buildRouteModel({ segments: [segs] }).points);
  const now = Date.parse("2027-07-10T08:00:00Z");
  const input = (route: RouteIndex, over: Partial<EtaInput> = {}): EtaInput => ({
    route,
    fromM: 0,
    fromAt: now,
    now,
    rideElapsedS: 0,
    ratio: 1,
    params: DEFAULT_RIDER_PARAMS,
    pauses: [],
    ...over,
  });

  it("berücksichtigt Höhenmeter (kein naiver Schnitt) und liefert eine Spannweite", () => {
    const eF = riderEta(input(mk(flat)), 60_000);
    const eC = riderEta(input(mk(climb)), 60_000);
    expect((eF.mid - now) / 3600_000).toBeCloseTo(60 / 33, 1);
    expect(eC.mid - now).toBeGreaterThan((eF.mid - now) * 2);
    expect(eF.low).toBeLessThan(eF.mid);
    expect(eF.high).toBeGreaterThan(eF.mid);
  });

  it("Unsicherheit wächst mit der Distanz, Ermüdung und Pausen verlängern", () => {
    const r = mk(flat);
    const e10 = riderEta(input(r), 10_000);
    const e60 = riderEta(input(r), 60_000);
    expect(e60.uncertaintyPct).toBeGreaterThan(e10.uncertaintyPct);
    const tired = riderEta(input(r, { rideElapsedS: 15 * 3600 }), 60_000);
    expect(tired.mid).toBeGreaterThan(e60.mid);
    const paused = riderEta(input(r, { pauses: [{ m: 30_000, durationS: 600 }] }), 60_000);
    expect(paused.mid - e60.mid).toBe(600_000);
  });

  it("ETA aktualisiert sich mit neuem Fortschritt und Kalibrierung", () => {
    const r = mk(flat);
    const a = riderEta(input(r), 60_000);
    const b = riderEta(input(r, { fromM: 30_000 }), 60_000);
    expect(b.mid).toBeLessThan(a.mid);
    const slow = riderEta(input(r, { ratio: 1.2 }), 60_000);
    expect(slow.mid).toBeGreaterThan(a.mid);
    const fn = makeEtaFn(input(r), 60_000);
    expect(Math.abs(fn(60_000)!.mid - a.mid)).toBeLessThan(2000);
  });

  it("Crew-Puffer: voraus / knapp / zu spät inkl. 15 min Vorbereitung", () => {
    const riderAt = (min: number) => ({ mid: now + min * 60_000, low: now + min * 60_000, high: now + min * 60_000, movingS: 0, pauseS: 0, uncertaintyPct: 0 });
    const prep = 15 * 60;
    expect(assessCrew({ now, riderEta: riderAt(60), carDurationS: 20 * 60, carArrivedAt: null, prepS: prep }).status).toBe("voraus"); // 25 min Puffer
    expect(assessCrew({ now, riderEta: riderAt(40), carDurationS: 20 * 60, carArrivedAt: null, prepS: prep }).status).toBe("knapp"); // 5 min
    const late = assessCrew({ now, riderEta: riderAt(30), carDurationS: 20 * 60, carArrivedAt: null, prepS: prep });
    expect(late.status).toBe("zu_spaet");
    expect(late.bufferS).toBe(-5 * 60);
    expect(late.departNow).toBe(true);
    // ohne Autoroute (Routing ausgefallen) keine erfundene Zeit:
    const none = assessCrew({ now, riderEta: riderAt(60), carDurationS: null, carArrivedAt: null, prepS: prep });
    expect(none.status).toBe("unbekannt");
    expect(none.bufferS).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
describe("Verpflegung", () => {
  it("Beispiel 2,5 h → 2 Flaschen, 2 PH 1000, 1 PF 90, 1 PF 30 = 210 g / 1,5 l / 1000 mg", () => {
    const pk = buildPackage(sectionNeed(2.5 * 3600, DEFAULT_TARGETS), DEFAULT_TARGETS);
    expect(pk.bottles).toBe(2);
    expect(pk.totals).toEqual({ carbsG: 210, fluidMl: 1500, sodiumMg: 1000 });
    const q = Object.fromEntries(pk.items.map((i) => [i.label, i.qty]));
    expect(q["PF 90 Gel"]).toBe(1);
    expect(q["PF 30 Gel oder Chew"]).toBe(1);
    expect(q["PH 1000 Tablette (500 mg Na)"]).toBe(2);
    expect(pk.warnings).toHaveLength(0);
  });

  it("rechnet bei geänderter Abschnittsdauer neu und warnt bei zu wenig Flaschen am Rad", () => {
    const short = buildPackage(sectionNeed(1.5 * 3600, DEFAULT_TARGETS), DEFAULT_TARGETS);
    expect(short.totals.carbsG).toBeGreaterThanOrEqual(126);
    expect(short.bottles).toBe(2); // 900 ml Ziel → 2 Flaschen à 750 ml
    const long = buildPackage(sectionNeed(4 * 3600, DEFAULT_TARGETS), DEFAULT_TARGETS);
    expect(long.bottles).toBe(4);
    expect(long.totals.carbsG).toBeGreaterThanOrEqual(336);
    expect(long.warnings[0]).toMatch(/Reichweite/);
  });
});

/* ------------------------------------------------------------------ */
describe("Stopps: bestätigen, nächster Stopp, auslassen", () => {
  const P = { lat: 46.6, lon: 9 };
  const mk = (code: string, km: number, o: Partial<StopLike> = {}): StopLike => ({
    id: code,
    code,
    name: code,
    sortOrder: km,
    kind: "planned",
    status: "confirmed",
    active: true,
    plannedKm: km,
    routeM: km * 1000,
    rider: P,
    riderPrecision: "verified",
    parking: P,
    parkingPrecision: "verified",
    maxStopMin: 4,
    fallbackStopId: null,
    ...o,
  });

  it("ohne Parkpin ODER Fahrer-Treffpunkt nicht bestätigbar", () => {
    expect(canConfirm({ rider: P, parking: null }).ok).toBe(false);
    expect(canConfirm({ rider: null, parking: P }).missing).toEqual(["Fahrer-Treffpunkt"]);
    expect(validateTransition(mk("S04", 211, { status: "review", parking: null }), "confirmed")).toMatch(/Parkplatz/);
    expect(validateTransition(mk("S04", 211, { status: "review" }), "confirmed")).toBeNull();
  });

  it("ausgelassener Stopp: nächster Stopp und Alternative werden neu bestimmt", () => {
    const stops = [mk("S01", 43), mk("S02", 88, { fallbackStopId: "F-X" }), mk("S03", 151), mk("F-X", 120, { kind: "fallback", active: false })];
    expect(nextStop(stops, 50_000)!.code).toBe("S02");
    const skipped = stops.map((s) => (s.code === "S02" ? { ...s, status: "skipped" as const } : s));
    expect(nextStop(skipped, 50_000)!.code).toBe("S03");
    expect(alternativeAfter(stops, stops[1])!.code).toBe("F-X"); // explizite Fallback-Zuordnung
    expect(alternativeAfter(stops, stops[0])!.code).toBe("S02");
  });
});

/* ------------------------------------------------------------------ */
describe("Berechtigungen, Nachrichten, Zeitzone", () => {
  it("Gast sieht nur die Live-Karte – keine sensiblen Daten, keine Historie", () => {
    expect(can("guest", "map.live")).toBe(true);
    expect(can("guest", "sensitive.read")).toBe(false);
    expect(can("guest", "map.history")).toBe(false);
    expect(can("guest", "messages.read")).toBe(false);
    expect(can("rider", "devices.manage")).toBe(false);
    expect(can("crew_driver", "route.manage")).toBe(false);
    expect(can(null, "project.read")).toBe(false);
    const now = Date.now();
    expect(membershipActive({ expiresAt: now - 1 }, now)).toBe(false);
    expect(membershipActive({ expiresAt: null, revokedAt: now }, now)).toBe(false);
  });

  it("Standort nur für das eigene, nicht widerrufene Gerät melden", () => {
    const dev = { userId: "u1", role: "rider" as const, revokedAt: null, trackingEnabled: true };
    expect(canReportForDevice("rider", "u1", dev)).toBe(true);
    expect(canReportForDevice("rider", "u2", dev)).toBe(false);
    expect(canReportForDevice("rider", "u1", { ...dev, revokedAt: 1 })).toBe(false);
    expect(canReportForDevice("guest", "u1", dev)).toBe(false);
  });

  it("Zustellstatus: lokal → gesendet → quittiert (nur durch andere Person)", () => {
    expect(deliveryState({ receivedAt: null, acks: [], senderUserId: "a" })).toBe("lokal");
    expect(deliveryState({ receivedAt: 1, acks: [{ userId: "a" }], senderUserId: "a" })).toBe("gesendet");
    expect(deliveryState({ receivedAt: 1, acks: [{ userId: "b" }], senderUserId: "a" })).toBe("bestätigt");
  });

  it("Europe/Zurich, Mitternacht und Sommerzeit", () => {
    const start = Date.parse("2027-07-10T02:00:00Z"); // 04:00 MESZ
    const after = Date.parse("2027-07-10T22:40:00Z"); // 00:40 am 11.07.
    expect(dayOffset(after, start)).toBe(1);
    expect(formatEta(after, start)).toMatch(/^00:40 \(\+1, So/);
    expect(formatEta(Date.parse("2027-07-10T21:59:00Z"), start)).toBe("23:59");
    expect(formatAge(start - 22_000, start)).toBe("vor 22 Sekunden");
  });
});
