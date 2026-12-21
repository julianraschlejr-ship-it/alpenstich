import type { Db } from "@/lib/server/db";
import { deleteProject } from "@/lib/server/services";
import { findDemoProject, seedDemo, type DemoRouteOverride } from "./seed";
import { initSim, stopSimTimers } from "./sim";

export const demoEnabled = () => process.env.DEMO_ENABLED !== "false";

declare global {
  // eslint-disable-next-line no-var
  var __demoInit: Promise<string> | undefined;
}

/** Demo-Projekt sicherstellen (wird beim ersten Aufruf angelegt). */
export async function ensureDemo(db: Db): Promise<string> {
  const existing = await findDemoProject(db);
  if (existing) return existing;
  globalThis.__demoInit ??= (async () => {
    const id = await seedDemo(db);
    await initSim(db, id);
    return id;
  })().finally(() => (globalThis.__demoInit = undefined));
  return globalThis.__demoInit;
}

/** „Demo zurücksetzen“: Demo-Projekt komplett löschen und neu erzeugen. Echte Projekte bleiben unberührt. */
export async function resetDemo(db: Db, opts: { rate?: number; running?: boolean; route?: DemoRouteOverride } = {}): Promise<string> {
  stopSimTimers();
  const old = await findDemoProject(db);
  if (old) await deleteProject(db, old);
  globalThis.__routeCache?.clear();
  const id = await seedDemo(db, opts.route);
  await initSim(db, id, opts);
  return id;
}
