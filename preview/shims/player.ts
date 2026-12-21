/**
 * Abspieler der aufgezeichneten Demo-Fahrt (statische Vorschau ohne Server).
 * Lädt frames.json, entpackt Lagebilder bei Bedarf und spielt sie zeitgerafft ab.
 */
import type { Snapshot } from "@/lib/core/snapshot";

type Packed = number | { l: Packed[] } | [number, ...Packed[]];
interface Data {
  schemas: string[][];
  pool: unknown[];
  frames: Packed[];
}

export type View = "zentrale" | "fahrer" | "fahrzeug" | "roadbook" | "notfall" | "verwaltung";
export const VIEWS: Array<[View, string]> = [
  ["zentrale", "Command Center"],
  ["fahrer", "Fahrer"],
  ["fahrzeug", "Fahrzeug"],
  ["roadbook", "Roadbook"],
  ["notfall", "Notfall"],
];

const ME: Partial<Record<View, { displayName: string; role: Snapshot["me"]["role"] }>> = {
  fahrer: { displayName: "Demo Radfahrer", role: "rider" },
  fahrzeug: { displayName: "Demo Crew-Fahrer", role: "crew_driver" },
};

interface State {
  data: Data | null;
  index: number;
  playing: boolean;
  speed: number; // Simulationsminuten pro Sekunde
  view: View;
  shownAt: number;
  toast: string | null;
}

const state: State = { data: null, index: 0, playing: true, speed: 1, view: "zentrale", shownAt: Date.now(), toast: null };
const subs = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  subs.forEach((f) => f());
};
export const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const getVersion = () => version;
export const getState = () => state;

const cache = new Map<number, Snapshot>();
function unpack(p: Packed, d: Data): unknown {
  if (typeof p === "number") return d.pool[p];
  if (Array.isArray(p)) {
    const keys = d.schemas[p[0] as number];
    const o: Record<string, unknown> = {};
    keys.forEach((k, i) => (o[k] = unpack(p[i + 1] as Packed, d)));
    return o;
  }
  return p.l.map((x) => unpack(x, d));
}
function frame(i: number): Snapshot {
  let s = cache.get(i);
  if (!s) {
    s = unpack(state.data!.frames[i], state.data!) as Snapshot;
    cache.set(i, s);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
  }
  return s;
}

/** Aktuelles Lagebild, angepasst an Ansicht und Abspielzustand. */
let lastKey = "";
let lastSnap: Snapshot | null = null;
export function currentSnapshot(): Snapshot | null {
  if (!state.data) return null;
  const key = `${state.index}|${state.view}|${state.playing}|${state.speed}`;
  if (key === lastKey && lastSnap) return lastSnap;
  const f = frame(state.index);
  const me = ME[state.view];
  lastSnap = {
    ...f,
    me: me ? { ...f.me, ...me } : f.me,
    clock: { ...f.clock, simulated: true, running: false, rate: Math.round(state.speed * 60) },
  };
  lastKey = key;
  return lastSnap;
}
export const frameCount = () => state.data?.frames.length ?? 0;
export const frameTime = (i: number) => (state.data ? (frame(i).clock.now as number) : 0);

export function setIndex(i: number) {
  state.index = Math.max(0, Math.min(frameCount() - 1, i));
  state.shownAt = Date.now();
  emit();
}
export function setPlaying(p: boolean) {
  state.playing = p;
  emit();
}
export function setSpeed(s: number) {
  state.speed = s;
  emit();
}
export function setView(v: View) {
  state.view = v;
  if (location.hash !== `#${v}`) history.replaceState(null, "", `#${v}`);
  emit();
}
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(msg: string) {
  state.toast = msg;
  emit();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
    emit();
  }, 3500);
}

export async function load(onProgress: (bytes: number) => void) {
  const res = await fetch("frames.json");
  if (!res.ok || !res.body) throw new Error(`Daten nicht ladbar (${res.status})`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
    onProgress(n);
  }
  const buf = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.length;
  }
  state.data = JSON.parse(new TextDecoder().decode(buf));
  // Start: kurz nach dem Start, wenn beide Geräte senden
  state.index = Math.min(10, frameCount() - 1);
  state.shownAt = Date.now();
  emit();
  setInterval(() => {
    if (!state.playing || !state.data) return;
    const stepMin = (frameTime(1) - frameTime(0)) / 60000 || 3;
    if ((Date.now() - state.shownAt) / 1000 >= stepMin / state.speed) {
      if (state.index >= frameCount() - 1) {
        state.playing = false;
        emit();
      } else setIndex(state.index + 1);
    }
  }, 200);
}
