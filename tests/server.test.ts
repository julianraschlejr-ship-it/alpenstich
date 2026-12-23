/**
 * Integrationstests gegen eine echte (eingebettete) PostgreSQL-Datenbank (PGlite, im Speicher).
 * Mit DATABASE_URL laufen dieselben Tests gegen PostgreSQL/PostGIS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { migrate, openDb, type Db } from "@/lib/server/db";
import { createSession, hashPassword } from "@/lib/server/auth";
import { DEFAULT_SETTINGS } from "@/lib/core/settings";
import {
  ackMessage,
  activateRoute,
  createDevice,
  createGuestLink,
  createStop,
  importRoute,
  postMessage,
  redeemGuestLink,
  setDeviceState,
  setStopStatus,
  updateStop,
} from "@/lib/server/services";
import { ingestFix } from "@/lib/server/ingest";
import { buildSnapshot } from "@/lib/server/state";
import { getProject, listStops, loadRoute } from "@/lib/server/repo";
import { plannedLegs } from "@/lib/server/crew";
import { DemoRoutingAdapter, NoRoutingAdapter } from "@/lib/server/routing";
import type { RouteIndex } from "@/lib/core/route";
import { gpxOf, line } from "./helpers";
import { POST as owntracksPOST } from "@/app/api/ingest/owntracks/route";
import { GET as projectGET, POST as projectPOST } from "@/app/api/p/[pid]/[...path]/route";

let db: Db;
let pid: string;
const users: Record<string, string> = {};
const tokens: Record<string, string> = {};
const actor = () => ({ id: users.admin, label: "Test-Admin" });

// 60 km Testroute, 1 Segment, mit Anstieg
const SEG = line({ lat: 46.6, lon: 7.2 }, 80, 60_000, 100, (m) => 600 + Math.max(0, Math.min(800, (m - 20_000) / 15)));
const GPX = gpxOf([SEG]);
let route: RouteIndex;
const T0 = Date.now() - 60 * 60_000;

beforeAll(async () => {
  db = await openDb(process.env.DATABASE_URL ? {} : { memory: true });
  await migrate(db);
  globalThis.__alpenstichDb = Promise.resolve(db);
  for (const r of ["admin", "navigator", "crew_driver", "rider", "outsider"]) {
    const u = await db.one<{ id: string }>(`insert into users(email, display_name, password_hash) values ($1,$2,$3) returning id`, [
      `${r}-${Math.random().toString(36).slice(2)}@test`,
      r,
      hashPassword("pw"),
    ]);
    users[r] = u!.id;
    tokens[r] = (await createSession(db, u!.id)).token;
  }
  const p = await db.one<{ id: string }>(`insert into projects(name, settings) values ('Test', $1::jsonb) returning id`, [JSON.stringify(DEFAULT_SETTINGS)]);
  pid = p!.id;
  for (const r of ["admin", "navigator", "crew_driver", "rider"]) await db.query(`insert into memberships(project_id, user_id, role) values ($1,$2,$3)`, [pid, users[r], r]);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

const req = (method: string, path: string, role: string | null, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-alpenstich": "1" } : {}), ...(role ? { cookie: `ar_session=${tokens[role]}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const call = (fn: typeof projectGET, r: NextRequest, path: string[]) => fn(r, { params: Promise.resolve({ pid, path }) });

describe("GPX-Import (Datenbank)", () => {
  it("speichert Original unverändert, erkennt Duplikate und versioniert", async () => {
    const r1 = await importRoute(db, pid, actor(), { name: "test.gpx", bytes: Buffer.from(GPX) });
    expect(r1.duplicate).toBeFalsy();
    const r2 = await importRoute(db, pid, actor(), { name: "nochmal.gpx", bytes: Buffer.from(GPX) });
    expect(r2.duplicate).toBe(true);
    const orig = await db.one<{ original_gpx: string }>(`select original_gpx from route_versions where id=$1`, [r1.routeVersionId]);
    expect(orig!.original_gpx).toBe(GPX);
    const project = await getProject(db, pid);
    expect(project!.activeRouteVersionId).toBe(r1.routeVersionId);
    const lr = await loadRoute(db, r1.routeVersionId);
    route = lr!.index;
    expect(route.totalM).toBeGreaterThan(59_000);
    // Version 2 (andere Datei) wird gespeichert, aber nicht automatisch aktiv
    const r3 = await importRoute(db, pid, actor(), { name: "v2.gpx", bytes: Buffer.from(gpxOf([SEG.slice(0, 300)])) });
    expect(r3.version).toBe(2);
    expect((await getProject(db, pid))!.activeRouteVersionId).toBe(r1.routeVersionId);
  });

  it("lehnt ungültige Dateien mit 422 ab", async () => {
    await expect(importRoute(db, pid, actor(), { name: "x.gpx", bytes: Buffer.from("<kml/>") })).rejects.toMatchObject({ status: 422 });
  });
});

describe("Stopps, Pins und Autoroute", () => {
  it("Stopp ohne Pins kann nicht bestätigt werden; mit beiden Pins schon", async () => {
    const s1 = await createStop(db, pid, actor(), { code: "S01", name: "Eins", plannedKm: 20, kind: "planned" });
    const s2 = await createStop(db, pid, actor(), { code: "S02", name: "Zwei", plannedKm: 40, kind: "planned" });
    const s3 = await createStop(db, pid, actor(), { code: "S03", name: "Drei", plannedKm: 55, kind: "planned" });
    await expect(setStopStatus(db, pid, s1.id, "confirmed", actor())).rejects.toMatchObject({ status: 422 });
    for (const [s, km] of [
      [s1, 20],
      [s2, 40],
      [s3, 55],
    ] as const) {
      const rider = route.pointAt(km * 1000);
      const parking = { lat: rider.lat + 0.001, lon: rider.lon }; // ~110 m daneben, separat gesetzt
      const cur = (await listStops(db, pid)).find((x) => x.id === s.id)!;
      await updateStop(db, pid, s.id, cur.version, { rider: { lat: rider.lat, lon: rider.lon }, riderPrecision: "verified", parking, parkingPrecision: "verified" }, actor());
      await setStopStatus(db, pid, s.id, "confirmed", actor());
    }
    const stops = await listStops(db, pid);
    expect(stops.every((s) => s.status === "confirmed")).toBe(true);
    expect(Math.abs(stops.find((s) => s.code === "S02")!.routeM! - 40_000)).toBeLessThan(50);
  });

  it("veralteter Bearbeitungsstand führt zu Konflikt statt stillem Überschreiben", async () => {
    const s = (await listStops(db, pid))[0];
    await updateStop(db, pid, s.id, s.version, { accessNotes: "A" }, actor());
    await expect(updateStop(db, pid, s.id, s.version, { accessNotes: "B" }, actor())).rejects.toMatchObject({ status: 409 });
  });

  it("Autoroute wird NIE aus der Fahrer-GPX abgeleitet; ohne Routingdienst keine erfundene Fahrzeit", async () => {
    const project = (await getProject(db, pid))!;
    const lr = await loadRoute(db, project.activeRouteVersionId);
    const legs = await plannedLegs(db, project, lr, await listStops(db, pid));
    expect(legs).toHaveLength(3);
    for (const l of legs) {
      expect(l.ok).toBe(false);
      expect(l.durationS).toBeNull();
      expect(l.coordinates ?? null).toBeNull();
    }
    expect((await new NoRoutingAdapter().route({ lat: 46.6, lon: 7.2 }, { lat: 46.7, lon: 7.3 })).ok).toBe(false);
    // Demo-Router erzeugt eine eigene, als DEMO markierte Strecke zwischen Parkplätzen
    const d = await new DemoRoutingAdapter(route).route(route.pointAt(0), route.pointAt(20_000));
    expect(d.ok && d.isDemo).toBe(true);
    if (d.ok) {
      const offRoute = d.coordinates.filter(([lon, lat]) => (route.nearest({ lat, lon })?.distM ?? 0) > 300).length;
      expect(offRoute).toBeGreaterThan(d.coordinates.length / 4);
    }
  });
});

describe("Live-Tracking, Nachträge und Lagebild", () => {
  let rider: { id: string; token: string; ingestUsername: string };
  let car: { id: string; token: string; ingestUsername: string };

  it("Geräte-Token werden nur gehasht gespeichert", async () => {
    rider = await createDevice(db, pid, { role: "rider", label: "Fahrer-Handy", source: "owntracks", userId: users.rider }, actor());
    car = await createDevice(db, pid, { role: "vehicle", label: "Auto", source: "owntracks" }, actor());
    const row = await db.one<Record<string, unknown>>(`select * from devices where id=$1`, [rider.id]);
    expect(JSON.stringify(row)).not.toContain(rider.token);
  });

  it("OwnTracks-Endpunkt: falsches Token 401, richtiges Token speichert die Position", async () => {
    const p = route.pointAt(10_000);
    const mk = (user: string, pw: string, tst: number, pt = p) =>
      new NextRequest("http://localhost:3000/api/ingest/owntracks", {
        method: "POST",
        headers: { authorization: "Basic " + Buffer.from(`${user}:${pw}`).toString("base64"), "content-type": "application/json" },
        body: JSON.stringify({ _type: "location", lat: pt.lat, lon: pt.lon, tst, acc: 8, vel: 30, batt: 80 }),
      });
    expect((await owntracksPOST(mk(rider.ingestUsername, "falsch", 1))).status).toBe(401);
    expect((await owntracksPOST(mk(car.ingestUsername, rider.token, 1))).status).toBe(401); // Token eines anderen Geräts
    const tst = Math.floor((Date.now() - 30_000) / 1000);
    const ok = await owntracksPOST(mk(rider.ingestUsername, rider.token, tst));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual([]);
    const latest = await db.one<{ device_time: Date }>(`select device_time from latest_device_positions where device_id=$1`, [rider.id]);
    expect(latest!.device_time.getTime()).toBe(tst * 1000);
  });

  it("verspätete Funkloch-Daten werden historisch einsortiert, 'jetzt' bleibt", async () => {
    const dev = { id: rider.id, projectId: pid, role: "rider" as const };
    const now = Date.now();
    const cur = await db.one<{ device_time: Date }>(`select device_time from latest_device_positions where device_id=$1`, [rider.id]);
    // drei Punkte aus dem Funkloch (älter als die aktuelle Position)
    for (const [km, ago] of [
      [8, 12],
      [8.5, 11],
      [9, 10],
    ])
      await ingestFix(db, dev, { ...route.pointAt(km * 1000), deviceTime: now - ago * 60_000, accuracyM: 10 }, "owntracks", now);
    const after = await db.one<{ device_time: Date }>(`select device_time from latest_device_positions where device_id=$1`, [rider.id]);
    expect(after!.device_time.getTime()).toBe(cur!.device_time.getTime());
    const hist = await db.query<{ device_time: Date; flags: string[] }>(`select device_time, flags from location_updates where device_id=$1 and accepted order by device_time`, [rider.id]);
    expect(hist).toHaveLength(4);
    expect(hist[0].flags).toContain("late");
    // Duplikat wird nicht nochmals gespeichert
    await ingestFix(db, dev, { ...route.pointAt(9000), deviceTime: now - 10 * 60_000, accuracyM: 10 }, "owntracks", now);
    const n = await db.one<{ n: number }>(`select count(*)::int n from location_updates where device_id=$1 and accepted`, [rider.id]);
    expect(n!.n).toBe(4);
  });

  it("Lagebild: beide Positionen, Distanz entlang GPX ≠ Luftlinie, ETA vorhanden", async () => {
    const dev = { id: car.id, projectId: pid, role: "vehicle" as const };
    const cp = route.pointAt(12_000);
    await ingestFix(db, dev, { lat: cp.lat + 0.01, lon: cp.lon, deviceTime: Date.now() - 5000, accuracyM: 6 }, "owntracks", Date.now());
    const snap = await buildSnapshot(db, pid, { id: users.navigator, displayName: "nav" }, "navigator");
    expect(snap.devices.map((d) => d.role).sort()).toEqual(["rider", "vehicle"]);
    expect(snap.devices.every((d) => d.position)).toBe(true);
    expect(snap.progress!.m).toBeGreaterThan(9900);
    expect(snap.next!.stopId).toBe((await listStops(db, pid)).find((s) => s.code === "S01")!.id);
    expect(snap.next!.riderDistM).toBeGreaterThan(9500);
    expect(snap.next!.riderEta).not.toBeNull();
    // ohne Routingdienst: keine Fahrzeit des Autos, aber ehrlicher Hinweis
    expect(snap.next!.car.assessment?.status ?? "unbekannt").toBe("unbekannt");
  });

  it("Stopp auslassen: nächster Stopp springt, MISSED-Nachricht nennt Alternative", async () => {
    const s1 = (await listStops(db, pid)).find((s) => s.code === "S01")!;
    await setStopStatus(db, pid, s1.id, "skipped", actor());
    const snap = await buildSnapshot(db, pid, { id: users.navigator, displayName: "nav" }, "navigator");
    expect(snap.stops.find((s) => s.id === snap.next!.stopId)!.code).toBe("S02");
    const missed = snap.messages.find((m) => m.code === "MISSED");
    expect(missed?.body).toMatch(/S02/);
  });

  it("Gerät stoppen → kein Live-Status; widerrufenes Token wird abgewiesen", async () => {
    await setDeviceState(db, pid, rider.id, { revoke: true }, actor());
    const p = route.pointAt(11_000);
    const r = await owntracksPOST(
      new NextRequest("http://localhost:3000/api/ingest/owntracks", {
        method: "POST",
        headers: { authorization: "Basic " + Buffer.from(`${rider.ingestUsername}:${rider.token}`).toString("base64") },
        body: JSON.stringify({ _type: "location", lat: p.lat, lon: p.lon, tst: Math.floor(Date.now() / 1000) }),
      }),
    );
    expect(r.status).toBe(401);
  });
});

describe("Zugriffskontrolle auf Standortdaten (API)", () => {
  it("ohne Anmeldung 401, Nicht-Mitglied 403, Mitglied 200", async () => {
    expect((await call(projectGET, req("GET", `/api/p/${pid}/state`, null), ["state"])).status).toBe(401);
    expect((await call(projectGET, req("GET", `/api/p/${pid}/state`, "outsider"), ["state"])).status).toBe(403);
    expect((await call(projectGET, req("GET", `/api/p/${pid}/state`, "crew_driver"), ["state"])).status).toBe(200);
  });

  it("verändernde Anfragen ohne CSRF-Header werden abgelehnt; Rollenrechte greifen", async () => {
    const noCsrf = new NextRequest(`http://localhost:3000/api/p/${pid}/messages`, {
      method: "POST",
      headers: { cookie: `ar_session=${tokens.rider}`, "content-type": "application/json" },
      body: JSON.stringify({ id: crypto.randomUUID(), code: "OK", createdAt: Date.now() }),
    });
    expect((await call(projectPOST, noCsrf, ["messages"])).status).toBe(403);
    // Fahrer darf keine Geräte verwalten
    expect((await call(projectPOST, req("POST", `/api/p/${pid}/devices`, "rider", { role: "rider", label: "x", source: "owntracks" }), ["devices"])).status).toBe(403);
    // Fahrer darf keine Route importieren
    const rv = await db.one<{ id: string }>(`select id from route_versions where project_id=$1 limit 1`, [pid]);
    expect((await call(projectPOST, req("POST", `/api/p/${pid}/routes/${rv!.id}/activate`, "rider", {}), ["routes", rv!.id, "activate"])).status).toBe(403);
  });

  it("Gast-Link: zeitlich begrenzt, ohne Kontakte, Nachrichten und Notizen", async () => {
    const { token } = await createGuestLink(db, pid, { label: "Familie", hours: 1 }, actor());
    const g = await redeemGuestLink(db, token);
    expect(g).toBeTruthy();
    const snap = await buildSnapshot(db, pid, { id: users.outsider, displayName: "Gast" }, "guest");
    expect(snap.messages).toHaveLength(0);
    expect(snap.emergency).toBeNull();
    expect(snap.stops.every((s) => s.accessNotes == null && s.materials.length === 0)).toBe(true);
    expect(snap.project.settings.backupContact).toBeNull();
    // Zuschauer: kein Begleitauto, keine Treffpunkt-/Parkplatz-Koordinaten, keine Warnungen/Protokolle
    expect(snap.devices.every((d) => d.role === "rider" && d.personName == null)).toBe(true);
    expect(snap.stops.every((s) => s.rider == null && s.parking == null)).toBe(true);
    expect(snap.plannedLegs).toHaveLength(0);
    expect(snap.next).toBeNull();
    expect(snap.warnings).toHaveLength(0);
    expect(snap.audit).toHaveLength(0);
    // Zuschauer kann nichts verändern
    tokens.guest = (await createSession(db, g!.userId)).token;
    const st = await call(projectPOST, req("GET", `/api/p/${pid}/state`, "guest"), ["state"]);
    expect(st.status).toBe(200);
    const s0 = snap.stops[0];
    for (const [m, path, body] of [
      ["POST", "messages", { id: crypto.randomUUID(), code: "MECH", body: null, stopId: null, createdAt: Date.now() }],
      ["POST", `stops/${s0.id}/status`, { to: "done" }],
      ["POST", `stops/${s0.id}/event`, { ev: "crew_arrived" }],
      ["PATCH", `stops/${s0.id}`, { version: s0.version, patch: { active: false } }],
      ["DELETE", "messages", {}],
      ["POST", "devices/app", {}],
      ["POST", "guest-links", { label: "x", hours: 1 }],
    ] as const) {
      const r = await call(projectPOST, req(m, `/api/p/${pid}/${path}`, "guest", body), path.split("/"));
      expect([401, 403], `${m} ${path}`).toContain(r.status);
    }
    await expect(redeemGuestLink(db, "falsch")).rejects.toMatchObject({ status: 403 });
    // Widerruf beendet auch bereits eingelöste Gast-Zugänge
    const link = await db.one<{ id: string }>(`select id from guest_links where project_id=$1 order by created_at desc limit 1`, [pid]);
    const del = await call(projectPOST, req("DELETE", `/api/p/${pid}/guest-links/${link!.id}`, "admin"), ["guest-links", link!.id]);
    expect(del.status).toBe(200);
    const gm = await db.one<{ revoked_at: Date | null }>(`select revoked_at from memberships where user_id=$1`, [g!.userId]);
    expect(gm!.revoked_at).not.toBeNull();
    await expect(redeemGuestLink(db, token)).rejects.toMatchObject({ status: 403 });
  });
});

describe("Nachrichten", () => {
  it("idempotent (Offline-Wiederholung) und Zustellstatus über Quittung", async () => {
    const id = crypto.randomUUID();
    const a = await postMessage(db, pid, { id, code: "ETA20", stopId: null, createdAt: Date.now() }, { id: users.rider, label: "Fahrer" }, "rider");
    const b = await postMessage(db, pid, { id, code: "ETA20", stopId: null, createdAt: Date.now() }, { id: users.rider, label: "Fahrer" }, "rider");
    expect(b.duplicate).toBe(true);
    expect(b.id).toBe(a.id);
    let snap = await buildSnapshot(db, pid, { id: users.rider, displayName: "Fahrer" }, "rider");
    expect(snap.messages.find((m) => m.id === id)!.delivery).toBe("gesendet");
    await ackMessage(db, pid, id, users.navigator);
    snap = await buildSnapshot(db, pid, { id: users.rider, displayName: "Fahrer" }, "rider");
    expect(snap.messages.find((m) => m.id === id)!.delivery).toBe("bestätigt");
  });
});

describe("Routenwechsel", () => {
  it("neue Version aktivieren lässt die Historie unverändert", async () => {
    const before = await db.query<{ id: string; route_m: number | null; route_version_id: string | null }>(`select id, route_m, route_version_id from location_updates order by id`);
    const versions = await db.query<{ id: string; version: number }>(`select id, version from route_versions where project_id=$1 order by version`, [pid]);
    await activateRoute(db, pid, versions[1].id, actor());
    const after = await db.query<{ id: string; route_m: number | null; route_version_id: string | null }>(`select id, route_m, route_version_id from location_updates order by id`);
    expect(after).toEqual(before);
    // Stopps, die nicht mehr auf der (kurzen) Route liegen, sind nicht mehr "bestätigt"
    const stops = await listStops(db, pid);
    expect(stops.find((s) => s.code === "S03")!.status).not.toBe("confirmed");
  });
});

describe("Native App: Handy registriert sich selbst als Tracker", () => {
  const otReq = (user: string, pw: string) =>
    new NextRequest("http://localhost:3000/api/ingest/owntracks", {
      method: "POST",
      headers: { authorization: "Basic " + Buffer.from(`${user}:${pw}`).toString("base64"), "content-type": "application/json" },
      body: JSON.stringify({ _type: "location", lat: 46.6, lon: 7.25, tst: Math.floor((Date.now() - 20_000) / 1000), acc: 8 }),
    });
  it("Rolle kommt aus der Mitgliedschaft; erneutes Registrieren macht das alte Token ungültig", async () => {
    const reg = (role: string, body: unknown) => call(projectPOST, req("POST", `/api/p/${pid}/devices/app`, role, body), ["devices", "app"]);
    expect((await reg("rider", { role: "vehicle", platform: "android" })).status).toBe(403);
    expect((await reg("crew_driver", { role: "rider", platform: "ios" })).status).toBe(403);
    expect((await reg("navigator", { platform: "ios" })).status).toBe(400);
    const r1 = await reg("rider", { platform: "android" });
    expect(r1.status).toBe(200);
    const a = (await r1.json()) as { deviceId: string; role: string; username: string; token: string };
    expect(a.role).toBe("rider");
    const stored = await db.one<{ token_hash: string; source: string; user_id: string }>(`select token_hash, source, user_id from devices where id=$1`, [a.deviceId]);
    expect(stored!.source).toBe("app");
    expect(stored!.user_id).toBe(users.rider);
    expect(stored!.token_hash).not.toContain(a.token);
    expect((await owntracksPOST(otReq(a.username, a.token))).status).toBe(200);
    const b = (await (await reg("rider", { platform: "android" })).json()) as typeof a;
    expect(b.deviceId).toBe(a.deviceId);
    expect((await owntracksPOST(otReq(a.username, a.token))).status).toBe(401);
    expect((await owntracksPOST(otReq(b.username, b.token))).status).toBe(200);
    const c = (await (await reg("crew_driver", { platform: "ios" })).json()) as typeof a;
    expect(c.role).toBe("vehicle");
  });
});

describe("Alle Nachrichten löschen", () => {
  it("nur Admin darf; danach sind die Nachrichten weg", async () => {
    const send = (role: string) => call(projectPOST, req("POST", `/api/p/${pid}/messages`, role, { id: crypto.randomUUID(), code: "MECH", createdAt: Date.now() }), ["messages"]);
    expect((await send("rider")).status).toBe(200);
    const del = (role: string) => call(projectPOST, req("DELETE", `/api/p/${pid}/messages`, role, {}), ["messages"]);
    expect((await del("navigator")).status).toBe(403);
    expect((await del("rider")).status).toBe(403);
    const ok = await del("admin");
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { deleted: number }).deleted).toBeGreaterThan(0);
    const n = await db.one<{ n: number }>(`select count(*)::int n from messages where project_id=$1`, [pid]);
    expect(n!.n).toBe(0);
  });
});
