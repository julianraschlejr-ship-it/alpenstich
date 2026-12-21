/**
 * DEMO-Simulator. Erzeugt simulierte Positionen für Fahrer und Auto und speist sie über
 * die ECHTE Ingest-Pipeline ein (Plausibilitätsprüfung, Nachträge, Fortschritt).
 * Läuft auf einer eigenen Simulationsuhr (beschleunigbar).
 */
import type { Db } from "@/lib/server/db";
import { ingestFix } from "@/lib/server/ingest";
import { clockNow, getProject, listStops, loadRoute, type SimClock, type Stop } from "@/lib/server/repo";
import { DemoRoutingAdapter } from "@/lib/server/routing";
import { postMessage, setStopStatus } from "@/lib/server/services";
import { audit, publish } from "@/lib/server/infra";
import { chunkTimeS } from "@/lib/core/eta";
import { destination, haversineM, bearingDeg, type LatLon } from "@/lib/core/geo";
import { isUsable, stopM } from "@/lib/core/stops";
import type { RawFix } from "@/lib/core/tracking";
import { DEMO_START } from "./seed";

export interface SimState {
  clock: SimClock;
  lastTick: number;
  seed: number;
  rider: {
    m: number;
    mode: "riding" | "stopped" | "waiting" | "halt" | "finished";
    until: number | null;
    stopId: string | null;
    lastSent: number;
    gapUntil: number | null;
    buffer: RawFix[];
    fixCount: number;
  };
  car: {
    pos: LatLon;
    mode: "idle" | "driving" | "waiting";
    targetStopId: string | null;
    leg: Array<[number, number]> | null;
    legPos: number;
    lastSent: number;
    gapUntil: number | null;
    slowUntil: number | null;
    holdUntil: number | null;
  };
  log: string[];
}

const STEP_S = 5;
const RIDER_EVERY_S = 15;
const CAR_EVERY_S = 20;
const CAR_KMH = 58;

function rng(state: SimState) {
  state.seed = (state.seed * 1664525 + 1013904223) % 4294967296;
  return state.seed / 4294967296;
}

export async function getSim(db: Db, projectId: string): Promise<SimState | null> {
  const r = await db.one<{ state: SimState }>(`select state from demo_state where project_id=$1`, [projectId]);
  return r?.state ?? null;
}
async function saveSim(db: Db, projectId: string, s: SimState) {
  await db.query(
    `insert into demo_state(project_id, state, updated_at) values ($1,$2::jsonb, now()) on conflict (project_id) do update set state=excluded.state, updated_at=now()`,
    [projectId, JSON.stringify(s)],
  );
}

export async function initSim(db: Db, projectId: string, opts: { rate?: number; running?: boolean } = {}) {
  const project = (await getProject(db, projectId))!;
  const route = (await loadRoute(db, project.activeRouteVersionId))!;
  const start = DEMO_START - 10 * 60 * 1000;
  const s: SimState = {
    clock: { baseReal: Date.now(), baseSim: start, rate: opts.rate ?? 30, running: opts.running ?? true },
    lastTick: start,
    seed: 42,
    rider: { m: 0, mode: "halt", until: DEMO_START, stopId: null, lastSent: 0, gapUntil: null, buffer: [], fixCount: 0 },
    car: { pos: route.stats.start, mode: "idle", targetStopId: null, leg: null, legPos: 0, lastSent: 0, gapUntil: null, slowUntil: null, holdUntil: null },
    log: ["Simulation initialisiert (Start 04:00, DEMO)."],
  };
  await saveSim(db, projectId, s);
  return s;
}

function legLength(c: Array<[number, number]>) {
  let d = 0;
  for (let i = 1; i < c.length; i++) d += haversineM({ lon: c[i - 1][0], lat: c[i - 1][1] }, { lon: c[i][0], lat: c[i][1] });
  return d;
}
function pointOnLeg(c: Array<[number, number]>, pos: number): { p: LatLon; heading: number } {
  let acc = 0;
  for (let i = 1; i < c.length; i++) {
    const a = { lon: c[i - 1][0], lat: c[i - 1][1] };
    const b = { lon: c[i][0], lat: c[i][1] };
    const d = haversineM(a, b);
    if (acc + d >= pos) {
      const t = d > 0 ? (pos - acc) / d : 0;
      return { p: { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t }, heading: bearingDeg(a, b) };
    }
    acc += d;
  }
  const l = c[c.length - 1];
  return { p: { lon: l[0], lat: l[1] }, heading: 0 };
}

declare global {
  // eslint-disable-next-line no-var
  var __simLocks: Map<string, Promise<void>> | undefined;
  // eslint-disable-next-line no-var
  var __simTimers: Map<string, NodeJS.Timeout> | undefined;
}

/** Führt die Simulation bis zur aktuellen Simulationszeit fort (idempotent, serialisiert). */
export async function tickSim(db: Db, projectId: string, maxSteps = 2000): Promise<void> {
  globalThis.__simLocks ??= new Map();
  const prev = globalThis.__simLocks.get(projectId) ?? Promise.resolve();
  const run = prev.then(() => doTick(db, projectId, maxSteps)).catch((e) => console.error("Simulation:", e));
  globalThis.__simLocks.set(projectId, run);
  return run;
}

async function doTick(db: Db, projectId: string, maxSteps: number) {
  const s = await getSim(db, projectId);
  if (!s) return;
  const project = await getProject(db, projectId);
  if (!project?.isDemo) return;
  const route = await loadRoute(db, project.activeRouteVersionId);
  if (!route) return;
  const target = clockNow(s.clock);
  if (target - s.lastTick < STEP_S * 1000) return;
  const devices = await db.query<{ id: string; role: "rider" | "vehicle" }>(`select id, role from devices where project_id=$1 and source='simulation' and revoked_at is null`, [projectId]);
  const riderDev = devices.find((d) => d.role === "rider");
  const carDev = devices.find((d) => d.role === "vehicle");
  const router = new DemoRoutingAdapter(route.index, CAR_KMH);
  let stops = await listStops(db, projectId);
  let steps = 0;
  let changed = false;
  const reload = async () => {
    stops = await listStops(db, projectId);
  };
  const riderNext = (): Stop | null =>
    stops.filter((x) => isUsable(x) && !x.riderDepartedAt && stopM(x) > s.rider.m - 100).sort((a, b) => stopM(a) - stopM(b))[0] ?? null;

  while (s.lastTick + STEP_S * 1000 <= target && steps < maxSteps) {
    steps++;
    const t = s.lastTick + STEP_S * 1000;
    s.lastTick = t;
    const R = s.rider;
    // ---------------- Fahrer ----------------
    if (R.mode === "halt" && R.until != null && t >= R.until) {
      R.mode = "riding";
      R.until = null;
    }
    if (R.mode === "riding") {
      const e0 = route.index.eleAt(R.m) ?? 0;
      const e1 = route.index.eleAt(Math.min(route.stats.totalM, R.m + 300)) ?? e0;
      const grade = (e1 - e0) / 300;
      const secPerKm = chunkTimeS(1000, Math.max(0, grade * 1000), grade, project.settings.rider);
      const v = (1000 / secPerKm) * (0.93 + rng(s) * 0.1);
      R.m = Math.min(route.stats.totalM, R.m + v * STEP_S);
      const nx = riderNext();
      if (nx && R.m >= stopM(nx)) {
        R.m = stopM(nx);
        R.stopId = nx.id;
        const crewThere = !!nx.crewArrivedAt;
        R.mode = crewThere ? "stopped" : "waiting";
        R.until = crewThere ? t + nx.maxStopMin * 60000 : t + 25 * 60000;
        await db.query(`update stops set rider_arrived_at=$2, version=version+1 where id=$1 and rider_arrived_at is null`, [nx.id, new Date(t)]);
        s.log.push(`${fmt(t)} Fahrer an ${nx.code}${crewThere ? "" : " – Crew noch nicht da, wartet"}`);
        if (!crewThere) await postMessage(db, projectId, { id: crypto.randomUUID(), code: "STOP", body: `An ${nx.code}, Crew nicht da – warte (SIM)`, stopId: nx.id, createdAt: t }, { id: null, label: "Simulation (Fahrer)" }, "rider");
        await reload();
        changed = true;
      }
      if (R.m >= route.stats.totalM - 1) {
        R.mode = "finished";
        s.log.push(`${fmt(t)} Fahrer im Ziel (DEMO)`);
      }
    } else if (R.mode === "waiting") {
      const st = stops.find((x) => x.id === R.stopId);
      if (st?.crewArrivedAt) {
        R.mode = "stopped";
        R.until = Math.max(t, st.crewArrivedAt) + st.maxStopMin * 60000;
      } else if (R.until != null && t >= R.until) {
        R.mode = "stopped";
        R.until = t + 60000;
      }
    } else if (R.mode === "stopped" && R.until != null && t >= R.until) {
      const st = stops.find((x) => x.id === R.stopId);
      if (st) {
        await db.query(`update stops set rider_departed_at=$2, version=version+1 where id=$1 and rider_departed_at is null`, [st.id, new Date(t)]);
        s.log.push(`${fmt(t)} Fahrer verlässt ${st.code}`);
        await reload();
        const st2 = stops.find((x) => x.id === st.id)!;
        if (st2.status === "confirmed") await setStopStatus(db, projectId, st.id, "done", { id: null, label: "Simulation" }, "automatisch abgeschlossen (Demo)");
        await reload();
      }
      R.mode = "riding";
      R.until = null;
      R.stopId = null;
      R.m += 30;
      changed = true;
    } else if (R.mode === "halt" && R.until == null) R.mode = "riding";

    // Fahrer-Fix senden (mit Funkloch-Puffer und gelegentlichem Ausreisser)
    if (riderDev && t - R.lastSent >= RIDER_EVERY_S * 1000 && t >= DEMO_START - 5 * 60000) {
      R.lastSent = t;
      R.fixCount++;
      const base = route.index.pointAt(R.m);
      const noise = destination(base, rng(s) * 8, rng(s) * 360);
      const outlier = R.fixCount % 280 === 0;
      const p = outlier ? destination(base, 2500, 90) : noise;
      const ahead = route.index.pointAt(Math.min(route.stats.totalM, R.m + 50));
      const moving = R.mode === "riding";
      const fix: RawFix = {
        lat: p.lat,
        lon: p.lon,
        deviceTime: t,
        accuracyM: outlier ? 15 : 5 + Math.round(rng(s) * 10),
        speedMps: moving ? 6 + rng(s) * 6 : 0,
        headingDeg: moving ? bearingDeg(base, ahead) : null,
        altitudeM: base.ele,
        batteryPct: Math.max(5, 100 - (t - DEMO_START) / 3600000 * 3.2),
      };
      if (R.gapUntil != null && t < R.gapUntil) R.buffer.push(fix);
      else {
        if (R.gapUntil != null) {
          s.log.push(`${fmt(t)} Fahrer wieder verbunden – ${R.buffer.length} gepufferte Positionen nachgeliefert`);
          R.gapUntil = null;
        }
        // erst aktuellen Fix, dann Nachträge (realistisch: Sender liefert Puffer nach) – Anzeige darf nicht zurückspringen
        await ingestFix(db, { id: riderDev.id, projectId, role: "rider" }, fix, "simulation", t);
        for (const b of R.buffer.splice(0)) await ingestFix(db, { id: riderDev.id, projectId, role: "rider" }, b, "simulation", t);
      }
    }

    // ---------------- Auto ----------------
    const C = s.car;
    const tgt = riderNext();
    if (C.mode !== "driving") {
      if (tgt && tgt.id !== C.targetStopId && (C.holdUntil == null || t >= C.holdUntil)) {
        const r = await router.route(C.pos, tgt.parking!);
        if (r.ok) {
          C.leg = r.coordinates;
          C.legPos = 0;
          C.mode = "driving";
          C.targetStopId = tgt.id;
          C.holdUntil = null;
          s.log.push(`${fmt(t)} Auto fährt los → ${tgt.code}`);
        }
      }
    } else if (C.leg) {
      if (tgt && tgt.id !== C.targetStopId) {
        const r = await router.route(C.pos, tgt.parking!);
        if (r.ok) {
          C.leg = r.coordinates;
          C.legPos = 0;
          C.targetStopId = tgt.id;
          s.log.push(`${fmt(t)} Auto: neues Ziel ${tgt.code}`);
        }
      }
      const slow = C.slowUntil != null && t < C.slowUntil ? 0.3 : 1;
      C.legPos += (CAR_KMH / 3.6) * slow * (0.85 + rng(s) * 0.25) * STEP_S;
      const len = legLength(C.leg);
      const pos = pointOnLeg(C.leg, Math.min(C.legPos, len));
      C.pos = pos.p;
      if (C.legPos >= len) {
        C.mode = "waiting";
        C.leg = null;
        const st = stops.find((x) => x.id === C.targetStopId);
        if (st) {
          await db.query(`update stops set crew_arrived_at=$2, version=version+1 where id=$1 and crew_arrived_at is null`, [st.id, new Date(t)]);
          s.log.push(`${fmt(t)} Auto am Parkplatz ${st.code}`);
          await reload();
          changed = true;
        }
      }
    }
    if (carDev && t - C.lastSent >= CAR_EVERY_S * 1000) {
      C.lastSent = t;
      const fix: RawFix = {
        lat: C.pos.lat,
        lon: C.pos.lon,
        deviceTime: t,
        accuracyM: 6 + Math.round(rng(s) * 8),
        speedMps: C.mode === "driving" ? 12 + rng(s) * 8 : 0,
        headingDeg: null,
        batteryPct: 88,
      };
      if (!(C.gapUntil != null && t < C.gapUntil)) await ingestFix(db, { id: carDev.id, projectId, role: "vehicle" }, fix, "simulation", t);
    }
  }
  if (steps >= maxSteps) s.lastTick = Math.max(s.lastTick, target - STEP_S * 1000);
  s.log = s.log.slice(-40);
  await saveSim(db, projectId, s);
  publish({ projectId, type: changed ? "stop" : "clock" });
}

const fmt = (t: number) => new Intl.DateTimeFormat("de-CH", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" }).format(new Date(t));

export type SimAction =
  | { kind: "run"; running: boolean }
  | { kind: "rate"; rate: number }
  | { kind: "advance"; minutes: number }
  | { kind: "rider_gap"; minutes: number }
  | { kind: "car_gap"; minutes: number }
  | { kind: "halt"; minutes: number }
  | { kind: "mechanic"; minutes: number }
  | { kind: "crew_late"; minutes: number }
  | { kind: "skip_next" };

export async function simAction(db: Db, projectId: string, a: SimAction, actor: { id: string | null; label: string }) {
  await tickSim(db, projectId);
  const s = await getSim(db, projectId);
  if (!s) throw new Error("keine Simulation");
  const now = clockNow(s.clock);
  const rebase = () => {
    s.clock.baseSim = now;
    s.clock.baseReal = Date.now();
  };
  switch (a.kind) {
    case "run":
      rebase();
      s.clock.running = a.running;
      break;
    case "rate":
      rebase();
      s.clock.rate = Math.max(1, Math.min(240, a.rate));
      break;
    case "advance":
      rebase();
      s.clock.baseSim = now + a.minutes * 60000;
      break;
    case "rider_gap":
      s.rider.gapUntil = now + a.minutes * 60000;
      s.log.push(`${fmt(now)} SZENARIO Funkloch Fahrer (${a.minutes} min)`);
      break;
    case "car_gap":
      s.car.gapUntil = now + a.minutes * 60000;
      s.log.push(`${fmt(now)} SZENARIO Funkloch Auto (${a.minutes} min)`);
      break;
    case "halt":
      s.rider.mode = "halt";
      s.rider.until = now + a.minutes * 60000;
      await postMessage(db, projectId, { id: crypto.randomUUID(), code: "STOP", body: "Kurzer Halt (SIM)", createdAt: now }, { id: null, label: "Simulation (Fahrer)" }, "rider");
      s.log.push(`${fmt(now)} SZENARIO Fahrer hält an (${a.minutes} min)`);
      break;
    case "mechanic":
      s.rider.mode = "halt";
      s.rider.until = now + a.minutes * 60000;
      await postMessage(db, projectId, { id: crypto.randomUUID(), code: "MECH", body: "Platten hinten (SIM)", createdAt: now }, { id: null, label: "Simulation (Fahrer)" }, "rider");
      s.log.push(`${fmt(now)} SZENARIO Defekt (${a.minutes} min)`);
      break;
    case "crew_late":
      s.car.slowUntil = now + a.minutes * 60000;
      s.car.holdUntil = now + Math.round(a.minutes / 2) * 60000;
      s.log.push(`${fmt(now)} SZENARIO Crew verspätet (Stau ${a.minutes} min)`);
      break;
    case "skip_next": {
      const stops = await listStops(db, projectId);
      const nx = stops.filter((x) => isUsable(x) && !x.riderDepartedAt && stopM(x) > s.rider.m + 500).sort((x, y) => stopM(x) - stopM(y))[0];
      if (nx) {
        await setStopStatus(db, projectId, nx.id, "skipped", actor, "Szenario: Stopp überspringen");
        s.log.push(`${fmt(now)} SZENARIO ${nx.code} übersprungen`);
      }
      break;
    }
  }
  await saveSim(db, projectId, s);
  await audit(db, { projectId, actorUserId: actor.id, actorLabel: actor.label, action: "demo_action", details: a });
  publish({ projectId, type: "clock" });
  return s;
}

/** Startet einen Hintergrund-Takt (nur Node-Server, nicht serverless). */
export function ensureSimTimer(db: Db, projectId: string) {
  globalThis.__simTimers ??= new Map();
  if (globalThis.__simTimers.has(projectId)) return;
  const t = setInterval(() => void tickSim(db, projectId, 400), 1000);
  t.unref?.();
  globalThis.__simTimers.set(projectId, t);
}
export function stopSimTimers() {
  for (const t of globalThis.__simTimers?.values() ?? []) clearInterval(t);
  globalThis.__simTimers?.clear();
}
