import type { Db } from "@/lib/server/db";
import { hashPassword } from "@/lib/server/auth";
import { importRoute, type Actor } from "@/lib/server/services";
import { loadRoute, getProject } from "@/lib/server/repo";
import { PRODUCT_TEMPLATES } from "@/lib/core/fuel";
import { destination, bearingDeg } from "@/lib/core/geo";
import { DEFAULT_SETTINGS } from "@/lib/core/settings";
import { DEMO_ANCHORS, DEMO_PASSES, demoGpx } from "./route";

/** Kandidaten aus dem bisherigen Roadbook – OHNE Pins (keine erfundenen Parkplätze/Treffpunkte). */
export const ROADBOOK_CANDIDATES: Array<{ code: string; name: string; km: number; kind: "planned" | "fallback" }> = [
  { code: "S01", name: "Zernez", km: 43, kind: "planned" },
  { code: "S02", name: "Bergün", km: 88, kind: "planned" },
  { code: "S03", name: "Ilanz", km: 151, kind: "planned" },
  { code: "S04", name: "Andermatt", km: 211, kind: "planned" },
  { code: "S05", name: "Grimselpass", km: 250, kind: "planned" },
  { code: "S06", name: "Brienz", km: 308, kind: "planned" },
  { code: "S07", name: "Jaun", km: 388, kind: "planned" },
  { code: "S08", name: "Morges", km: 468, kind: "planned" },
  { code: "F-DIS", name: "Disentis", km: 182, kind: "fallback" },
  { code: "F-MEI", name: "Meiringen", km: 282, kind: "fallback" },
  { code: "F-WIM", name: "Wimmis", km: 348, kind: "fallback" },
  { code: "F-ORO", name: "Oron-la-Ville", km: 429, kind: "fallback" },
  { code: "F-VER", name: "Versoix", km: 500, kind: "fallback" },
];

/**
 * Kandidaten für ECHTE Projekte: Orte an der Fahrer-GPX (Strava-Route via Flüela, Oberalp, Furka,
 * Grimsel, Jaunpass). km = Projektion des Ortszentrums auf die GPX (gerundet). OHNE Pins:
 * Treffpunkt und Parkplatz-Einfahrt setzt und bestätigt die Crew selbst.
 */
export const ROUTE_CANDIDATES: Array<{ code: string; name: string; km: number; kind: "planned" | "fallback" }> = [
  { code: "S01", name: "Davos", km: 66.7, kind: "planned" },
  { code: "S02", name: "Thusis", km: 111.2, kind: "planned" },
  { code: "S03", name: "Ilanz", km: 145.8, kind: "planned" },
  { code: "S04", name: "Andermatt", km: 207.4, kind: "planned" },
  { code: "S05", name: "Grimselpass", km: 244.7, kind: "planned" },
  { code: "S06", name: "Brienz", km: 289.5, kind: "planned" },
  { code: "S07", name: "Jaun", km: 367.0, kind: "planned" },
  { code: "S08", name: "Châtel-St-Denis", km: 408.7, kind: "planned" },
  { code: "S09", name: "Morges", km: 451.1, kind: "planned" },
  { code: "F-SUS", name: "Susch", km: 38.0, kind: "fallback" },
  { code: "F-DIS", name: "Disentis", km: 175.8, kind: "fallback" },
  { code: "F-SPI", name: "Spiez", km: 323.7, kind: "fallback" },
  { code: "F-BUL", name: "Bulle", km: 388.6, kind: "fallback" },
  { code: "F-NYO", name: "Nyon", km: 477.2, kind: "fallback" },
];

const DEFAULT_MATERIALS = [
  { label: "Flaschentausch (volle Flaschen bereit)", done: false },
  { label: "Leergut / Verpackungsmüll übernehmen", done: false },
  { label: "Kleidung nach Wetter (Weste, Ärmlinge, Regenjacke)", done: false },
  { label: "Licht geladen / Front & Rück geprüft", done: false },
  { label: "AXS-Akkus (Schaltwerk/Umwerfer) geprüft", done: false },
  { label: "Bike-Check: Reifen, Bremsen, Kette", done: false },
];

export async function seedCandidates(db: Db, projectId: string, list = ROADBOOK_CANDIDATES) {
  let order = 10;
  for (const c of [...list].sort((a, b) => a.km - b.km)) {
    await db.query(
      `insert into stops(project_id, code, name, planned_km, kind, status, active, sort_order, materials, max_stop_min, access_notes)
       values ($1,$2,$3,$4,$5,'draft',$6,$7,$8::jsonb,$9,$10) on conflict (project_id, code) do nothing`,
      [projectId, c.code, c.name, c.km, c.kind, c.kind !== "fallback", order, JSON.stringify(DEFAULT_MATERIALS), 4, "Kandidat aus Roadbook – Zufahrt, Parkrecht und Treffpunkt vor Ort prüfen."],
    );
    order += 10;
  }
}

export async function seedProducts(db: Db, projectId: string, inventory?: Record<string, number>) {
  let i = 0;
  for (const p of PRODUCT_TEMPLATES) {
    const r = await db.one<{ id: string }>(
      `insert into fuel_products(project_id, name, kind, carbs_g, sodium_mg, fluid_ml, unit, sort_order) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [projectId, p.name, p.kind, p.carbsG, p.sodiumMg, p.fluidMl, p.unit, i++],
    );
    if (inventory && inventory[p.name] != null) await db.query(`insert into inventory(project_id, product_id, initial_qty) values ($1,$2,$3)`, [projectId, r!.id, inventory[p.name]]);
  }
}

/** Legt ein echtes (leeres) Projekt mit Kandidaten (ohne Pins) an. */
export async function createProject(db: Db, name: string, adminUserId: string) {
  const p = await db.one<{ id: string }>(`insert into projects(name, settings) values ($1, $2::jsonb) returning id`, [name, JSON.stringify(DEFAULT_SETTINGS)]);
  await db.query(`insert into memberships(project_id, user_id, role) values ($1,$2,'admin')`, [p!.id, adminUserId]);
  await seedCandidates(db, p!.id, ROUTE_CANDIDATES);
  await seedProducts(db, p!.id);
  return p!.id;
}

export const DEMO_USERS = [
  { email: "admin@demo.alpenstich", name: "Demo Admin", role: "admin", phone: "+41 79 000 00 01" },
  { email: "navigator@demo.alpenstich", name: "Demo Navigator", role: "navigator", phone: "+41 79 000 00 02" },
  { email: "crewfahrer@demo.alpenstich", name: "Demo Crew-Fahrer", role: "crew_driver", phone: "+41 79 000 00 03" },
  { email: "fahrer@demo.alpenstich", name: "Demo Radfahrer", role: "rider", phone: "+41 79 000 00 04" },
  { email: "zuschauer@demo.alpenstich", name: "Demo Zuschauer", role: "guest", phone: null },
] as const;

/** Demo-Start: fiktiv Sa 10.07.2027 04:00 Europe/Zurich (= 02:00 UTC, Sommerzeit). */
export const DEMO_START = Date.parse("2027-07-10T02:00:00Z");

/**
 * Optional: Demo mit einer echten Fahrer-GPX statt der erfundenen Route (nur für die Vorschau).
 * Stopps, Pins, Gefahren und Positionen bleiben fiktiv und als DEMO markiert.
 */
export interface DemoRouteOverride {
  gpx: string;
  fileName: string;
  label: string;
  /** Orte an der Route; km wird per Projektion auf die GPX bestimmt. */
  candidates: Array<{ code: string; name: string; lat: number; lon: number; kind: "planned" | "fallback" }>;
  /** Code des Stopps ohne Pins (dort setzt man im Ablauf selbst die Pins). */
  withoutPins: string;
  passes: Array<{ name: string; km: number }>;
  hazards: Array<{ name: string; km: number; sev: string; kind?: string }>;
  borderKm: number | null;
}

export async function seedDemo(db: Db, override?: DemoRouteOverride): Promise<string> {
  const settings = { ...DEFAULT_SETTINGS, borderKm: override ? override.borderKm : 520, backupContact: { name: "Backup-Kontakt (DEMO)", phone: "+41 79 000 00 99" }, emergencyNotes: "DEMO: Vereinbarter Fallback bei Funkloch: am nächsten bestätigten Stopp warten, nach 30 min telefonieren." };
  const p = await db.one<{ id: string }>(
    `insert into projects(name, is_demo, planned_start_at, settings) values ($1, true, $2, $3::jsonb) returning id`,
    ["DEMO · Projekt Alpenstich", new Date(DEMO_START), JSON.stringify(settings)],
  );
  const projectId = p!.id;
  for (const u of DEMO_USERS) {
    let row = await db.one<{ id: string }>(`select id from users where email=$1`, [u.email]);
    if (!row) row = await db.one<{ id: string }>(`insert into users(email, display_name, password_hash) values ($1,$2,$3) returning id`, [u.email, u.name, hashPassword("demo")]);
    await db.query(`insert into memberships(project_id, user_id, role, phone) values ($1,$2,$3,$4)`, [projectId, row!.id, u.role, u.phone]);
  }
  const admin = await db.one<{ id: string }>(`select id from users where email=$1`, [DEMO_USERS[0].email]);
  const actor: Actor = { id: admin!.id, label: "Demo-Setup" };
  let candidates = ROADBOOK_CANDIDATES;
  if (override) {
    const { parseGpx, buildRouteModel } = await import("@/lib/core/gpx");
    const { RouteIndex } = await import("@/lib/core/route");
    const idx = new RouteIndex(buildRouteModel(parseGpx(override.gpx)).points);
    candidates = override.candidates.map((c) => ({ code: c.code, name: c.name, kind: c.kind, km: Math.round(idx.nearest(c)!.m / 100) / 10 }));
  }
  await seedCandidates(db, projectId, candidates);
  await seedProducts(db, projectId, {
    "PF 30 Gel": 30,
    "PF 30 Chew": 20,
    "PF 90 Gel": 16,
    "Carb Only Drink Mix (Flasche)": 28,
    "PH 1000 Tablette": 30,
    "Wasser (Flasche)": 12,
  });
  // Fiktive Route durch die ECHTE Import-Pipeline
  const gpx = override?.gpx ?? demoGpx();
  await importRoute(db, projectId, actor, { name: override?.fileName ?? "DEMO-route-FIKTIV.gpx", bytes: Buffer.from(gpx) }, { activate: true, isDemo: !override, label: override?.label ?? "DEMO – fiktive Route (nicht real)" });
  const project = (await getProject(db, projectId))!;
  const route = (await loadRoute(db, project.activeRouteVersionId))!;

  // Fiktive Demo-Pins für alle Kandidaten AUSSER S04 Andermatt (dort setzt man im Ablauf selbst die Pins).
  const withPins = override
    ? new Set(override.candidates.filter((c) => c.code !== override.withoutPins).map((c) => c.code))
    : new Set(["S01", "S02", "S03", "S05", "S06", "S07", "S08", "F-MEI", "F-WIM", "F-ORO"]);
  const stops = await db.query<{ id: string; code: string; planned_km: number }>(`select id, code, planned_km from stops where project_id=$1`, [projectId]);
  for (const s of stops) {
    if (!withPins.has(s.code)) {
      await db.query(`update stops set status='review' where id=$1`, [s.id]);
      continue;
    }
    const m = s.planned_km * 1000;
    const rp = route.index.pointAt(m);
    const ahead = route.index.pointAt(Math.min(route.stats.totalM, m + 200));
    const br = bearingDeg(rp, ahead);
    const park = destination(rp, 140 + ((s.planned_km * 37) % 120), br + 90);
    await db.query(
      `update stops set rider_lat=$2, rider_lon=$3, rider_precision='demo', parking_lat=$4, parking_lon=$5, parking_precision='demo', is_demo_pin=true,
         route_m=$6, route_offset_m=0, route_version_id=$7, status='confirmed',
         footpath_note='DEMO: fiktiver Fussweg ca. 150 m – vor Ort prüfen', parking_rights='DEMO: nicht geprüft', max_stop_min=$8
       where id=$1`,
      [s.id, rp.lat, rp.lon, park.lat, park.lon, m, route.id, s.code.startsWith("F-") ? 5 : 4],
    );
  }
  // POIs (Pässe, Gefahren, Grenze) – DEMO
  if (override)
    for (const ps of override.passes) {
      const pt = route.index.pointAt(ps.km * 1000);
      await db.query(`insert into route_pois(project_id, kind, name, note, lat, lon, route_m, severity, is_demo) values ($1,'pass',$2,$3,$4,$5,$6,'info',false)`, [projectId, ps.name, pt.ele != null ? `${Math.round(pt.ele)} m (Höhe aus GPX)` : null, pt.lat, pt.lon, ps.km * 1000]);
    }
  else
    for (const a of DEMO_ANCHORS.filter((x) => DEMO_PASSES.includes(x.name)))
      await db.query(`insert into route_pois(project_id, kind, name, note, lat, lon, route_m, severity, is_demo) values ($1,'pass',$2,$3,$4,$5,$6,'info',true)`, [projectId, a.name, `${a.ele} m (DEMO-Höhe)`, a.lat, a.lon, a.km * 1000]);
  const hz = override?.hazards ?? [
    { name: "Abfahrt mit Kehren (DEMO)", km: 80, sev: "warn" },
    { name: "Tunnel, Licht einschalten (DEMO)", km: 205, sev: "warn" },
    { name: "Baustelle Ampel (DEMO)", km: 330, sev: "info" },
    { name: "Grenzübergang CH → FR (DEMO)", km: 520, sev: "info", kind: "border" },
  ];
  for (const h of hz) {
    const pt = route.index.pointAt(h.km * 1000);
    await db.query(`insert into route_pois(project_id, kind, name, lat, lon, route_m, severity, is_demo) values ($1,$2,$3,$4,$5,$6,$7,true)`, [projectId, h.kind ?? "hazard", h.name, pt.lat, pt.lon, h.km * 1000, h.sev]);
  }
  // Simulierte Geräte
  const rider = await db.one<{ id: string }>(`select id from users where email=$1`, [DEMO_USERS[3].email]);
  const driver = await db.one<{ id: string }>(`select id from users where email=$1`, [DEMO_USERS[2].email]);
  await db.query(`insert into devices(project_id, role, label, person_name, user_id, source) values ($1,'rider','Fahrer-Handy (SIMULIERT)','Demo Radfahrer',$2,'simulation')`, [projectId, rider!.id]);
  await db.query(`insert into devices(project_id, role, label, person_name, user_id, source) values ($1,'vehicle','Begleitauto (SIMULIERT)','Demo Crew',$2,'simulation')`, [projectId, driver!.id]);
  return projectId;
}

export async function findDemoProject(db: Db): Promise<string | null> {
  const r = await db.one<{ id: string }>(`select id from projects where is_demo order by created_at desc limit 1`);
  return r?.id ?? null;
}
