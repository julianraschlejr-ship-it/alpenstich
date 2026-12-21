/**
 * Erzeugt die Daten der statischen Vorschau: lässt die Demo-Fahrt einmal komplett
 * durchlaufen (echte Simulation + echte Lagebild-Berechnung) und speichert die Lagebilder.
 *   npx tsx preview/frames.ts <zielordner> [schrittMinuten]
 */
import fs from "node:fs";
import path from "node:path";
import { migrate, openDb } from "../src/lib/server/db";
import { resetDemo } from "../src/lib/demo/control";
import { getSim, simAction, tickSim } from "../src/lib/demo/sim";
import { buildSnapshot } from "../src/lib/server/state";
import { clockNow } from "../src/lib/server/repo";
import { DEMO_USERS } from "../src/lib/demo/seed";
import { realRouteOverride } from "./realroute";

const out = process.argv[2] ?? "preview/dist";
const stepMin = Number(process.argv[3] ?? 2);
// Optional: echte Fahrer-GPX (Pfad); sonst die erfundene Demo-Route
const gpxPath = process.argv[4] || process.env.PREVIEW_GPX || "";

async function main() {
  const db = await openDb({ memory: true });
  await migrate(db);
  const pid = await resetDemo(db, { running: false, route: gpxPath ? realRouteOverride(fs.readFileSync(gpxPath, "utf8")) : undefined });
  const nav = await db.one<{ id: string }>(`select id from users where email=$1`, [DEMO_USERS[1].email]);
  const actor = { id: nav!.id, label: "Vorschau" };
  // Szenarien zu festen Zeiten (Minuten nach Start) – zeigen Ausnahmefälle in der Vorschau
  const scenarios: Record<number, Parameters<typeof simAction>[2]> = {
    300: { kind: "rider_gap", minutes: 12 },
    540: { kind: "mechanic", minutes: 8 },
    780: { kind: "crew_late", minutes: 40 },
  };
  const frames: unknown[] = [];
  let t = 0;
  for (;;) {
    await tickSim(db, pid);
    const snap = await buildSnapshot(db, pid, { id: nav!.id, displayName: "Demo Navigator" }, "navigator");
    frames.push(snap);
    const sim = await getSim(db, pid);
    if (sim!.rider.mode === "finished" && frames.length > 3) {
      // noch zwei Bilder nach Zielankunft
      if ((sim as unknown as { __done?: number }).__done === undefined) (sim as unknown as { __done?: number }).__done = 0;
    }
    if (sim!.rider.mode === "finished" && t > 60) {
      for (let i = 0; i < 2; i++) {
        await simAction(db, pid, { kind: "advance", minutes: stepMin }, actor);
        await tickSim(db, pid);
        frames.push(await buildSnapshot(db, pid, { id: nav!.id, displayName: "Demo Navigator" }, "navigator"));
      }
      break;
    }
    if (t > 30 * 60) break;
    for (const [at, a] of Object.entries(scenarios)) if (Number(at) > t && Number(at) <= t + stepMin) await simAction(db, pid, a, actor);
    await simAction(db, pid, { kind: "advance", minutes: stepMin }, actor);
    t += stepMin;
    if (t % 120 === 0) console.log(`… ${t / 60} h, ${frames.length} Bilder, Uhr ${new Date(clockNow(sim!.clock)).toISOString()}`);
  }
  // Kompakt speichern: Zahlen sinnvoll runden (Koordinaten 6, sonst 1 Nachkommastelle),
  // gleiche Werte nur einmal (bis in die Felder von Listeneinträgen, z. B. pro Stopp).
  const round = (v: unknown): unknown => {
    if (typeof v === "number") return Number.isInteger(v) ? v : Math.abs(v) < 400 ? Math.round(v * 1e6) / 1e6 : Math.round(v * 10) / 10;
    if (Array.isArray(v)) return v.map(round);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]));
    return v;
  };
  const pool: string[] = [];
  const idx = new Map<string, number>();
  const ref = (v: unknown) => {
    const s = JSON.stringify(v);
    let i = idx.get(s);
    if (i === undefined) {
      i = pool.length;
      pool.push(s);
      idx.set(s, i);
    }
    return i;
  };
  // Packformat: Zahl = Verweis in pool; {l:[…]} = Liste; [schema, …werte] = Objekt mit Feldnamen aus schemas
  const schemas: string[][] = [];
  const schemaIdx = new Map<string, number>();
  const schemaOf = (keys: string[]) => {
    const k = keys.join("\u0000");
    let i = schemaIdx.get(k);
    if (i === undefined) {
      i = schemas.length;
      schemas.push(keys);
      schemaIdx.set(k, i);
    }
    return i;
  };
  const pack = (v: unknown, depth: number): unknown => {
    if (depth > 0 && Array.isArray(v)) return { l: v.map((x) => pack(x, depth - 1)) };
    if (depth > 0 && v && typeof v === "object") {
      const keys = Object.keys(v);
      return [schemaOf(keys), ...keys.map((k) => pack((v as Record<string, unknown>)[k], depth - 1))];
    }
    return ref(v);
  };
  const packed = frames.map((f) => pack(round(f), 3));
  fs.mkdirSync(out, { recursive: true });
  const json = JSON.stringify({ schemas, pool: pool.map((s) => JSON.parse(s)), frames: packed });
  fs.writeFileSync(path.join(out, "frames.json"), json);
  console.log(`${frames.length} Bilder, ${(json.length / 1e6).toFixed(1)} MB`);
  await db.close();
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
