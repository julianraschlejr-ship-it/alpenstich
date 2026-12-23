"use client";
/**
 * Hintergrund-Standort in der nativen App (Android/iOS, Capacitor).
 * - Das Handy registriert sich als eigenes Tracker-Gerät (Token nur einmal erhalten, lokal gespeichert).
 * - Positionen kommen vom Plugin "BackgroundGeolocation" (läuft auch bei gesperrtem Bildschirm).
 * - Gesendet wird über natives HTTP (CapacitorHttp) an denselben Endpunkt wie OwnTracks.
 * - Funkloch: Positionen werden gepuffert (lokal gespeichert) und später der Reihe nach nachgeliefert.
 * Im normalen Browser ist nichts davon aktiv.
 */
import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";

interface Loc {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  bearing: number | null;
  speed: number | null;
  time: number | null;
}
interface BgPlugin {
  addWatcher(opts: Record<string, unknown>, cb: (loc?: Loc, err?: { code?: string; message?: string }) => void): Promise<string>;
  removeWatcher(opts: { id: string }): Promise<void>;
  openSettings(): Promise<void>;
}
const Bg = registerPlugin<BgPlugin>("BackgroundGeolocation");

export interface NativeCfg {
  pid: string;
  role: "rider" | "vehicle";
  deviceId: string;
  username: string;
  token: string;
  on: boolean;
}
export interface NativeStatus {
  running: boolean;
  queued: number;
  lastFixAt: number | null;
  lastSentAt: number | null;
  error: string | null;
}

const KEY = "alpenstich.native.cfg.v1";
const QKEY = "alpenstich.native.queue.v1";
const MAX_QUEUE = 5000;
const MIN_INTERVAL_MS = 5000;

export const isNative = () => typeof window !== "undefined" && Capacitor.isNativePlatform();
export const nativePlatform = () => Capacitor.getPlatform() as "android" | "ios" | "web";

export function readCfg(): NativeCfg | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}
function writeCfg(c: NativeCfg | null) {
  if (c) localStorage.setItem(KEY, JSON.stringify(c));
  else localStorage.removeItem(KEY);
}
type Payload = Record<string, unknown>;
let queue: Payload[] = [];
try {
  if (typeof localStorage !== "undefined") queue = JSON.parse(localStorage.getItem(QKEY) ?? "[]");
} catch {
  queue = [];
}
const saveQueue = () => {
  try {
    localStorage.setItem(QKEY, JSON.stringify(queue));
  } catch {
    /* Speicher voll: Puffer bleibt im Arbeitsspeicher */
  }
};

let watcherId: string | null = null;
let lastQueuedAt = 0;
let flushing = false;
let retry: ReturnType<typeof setTimeout> | null = null;
const status: NativeStatus = { running: false, queued: queue.length, lastFixAt: null, lastSentAt: null, error: null };
const listeners = new Set<(s: NativeStatus) => void>();
const emit = () => {
  status.queued = queue.length;
  listeners.forEach((l) => l({ ...status }));
};
export function subscribeNative(l: (s: NativeStatus) => void) {
  listeners.add(l);
  l({ ...status });
  return () => {
    listeners.delete(l);
  };
}

async function flush() {
  const cfg = readCfg();
  if (flushing || !cfg || !queue.length) return;
  flushing = true;
  try {
    while (queue.length) {
      const item = queue[0];
      let res;
      try {
        res = await CapacitorHttp.post({
          url: `${location.origin}/api/ingest/owntracks`,
          headers: { "Content-Type": "application/json", Authorization: "Basic " + btoa(`${cfg.username}:${cfg.token}`) },
          data: item,
          connectTimeout: 15000,
          readTimeout: 15000,
        });
      } catch (e) {
        status.error = "Kein Netz – Positionen werden gespeichert und später gesendet";
        break;
      }
      if (res.status === 401) {
        status.error = "Zugang ungültig (Gerät widerrufen?) – bitte „Neu verbinden“";
        break;
      }
      if (res.status === 429 || res.status >= 500) {
        status.error = `Server antwortet ${res.status} – neuer Versuch folgt`;
        break;
      }
      // 2xx, aber auch 4xx (z. B. unplausible Daten) – Punkt nicht endlos wiederholen
      queue.shift();
      status.lastSentAt = Date.now();
      status.error = null;
    }
  } finally {
    flushing = false;
    saveQueue();
    emit();
    if (queue.length && !retry) retry = setTimeout(() => ((retry = null), void flush()), 15000);
  }
}

function onLocation(loc?: Loc, err?: { code?: string; message?: string }) {
  if (err) {
    status.error = err.code === "NOT_AUTHORIZED" ? "Standort nicht erlaubt – in den Einstellungen „Immer erlauben“ wählen" : (err.message ?? "Standortfehler");
    emit();
    return;
  }
  if (!loc) return;
  const t = loc.time ?? Date.now();
  status.lastFixAt = t;
  if (t - lastQueuedAt < MIN_INTERVAL_MS) return emit();
  lastQueuedAt = t;
  queue.push({
    _type: "location",
    lat: loc.latitude,
    lon: loc.longitude,
    tst: Math.round(t / 1000),
    acc: Math.round(loc.accuracy),
    ...(loc.altitude != null ? { alt: Math.round(loc.altitude) } : {}),
    ...(loc.speed != null && loc.speed >= 0 ? { vel: Math.round(loc.speed * 3.6) } : {}),
    ...(loc.bearing != null ? { cog: Math.round(loc.bearing) } : {}),
    tid: "AP",
  });
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  saveQueue();
  emit();
  void flush();
}

async function startWatcher() {
  if (watcherId) return;
  const cfg = readCfg();
  watcherId = await Bg.addWatcher(
    {
      backgroundTitle: cfg?.role === "vehicle" ? "Alpenstich: Auto-Standort aktiv" : "Alpenstich: Fahrer-Standort aktiv",
      backgroundMessage: "Sendet die Position an Race Control. In der App ausschalten.",
      requestPermissions: true,
      stale: false,
      distanceFilter: 10,
    },
    onLocation,
  );
  status.running = true;
  emit();
}

/** Beim App-Start: war das Senden eingeschaltet, wieder aufnehmen. */
export async function resumeIfOn() {
  if (!isNative()) return;
  const cfg = readCfg();
  if (cfg?.on) {
    try {
      await startWatcher();
    } catch (e) {
      status.error = e instanceof Error ? e.message : String(e);
      emit();
    }
  }
  void flush();
  window.addEventListener("online", () => void flush());
}

/** Einschalten: Gerät registrieren (falls nötig) und Standort senden. */
export async function startNative(pid: string, role: "rider" | "vehicle", register: () => Promise<{ deviceId: string; username: string; token: string; role: "rider" | "vehicle" }>) {
  let cfg = readCfg();
  if (!cfg || cfg.pid !== pid || cfg.role !== role) {
    const r = await register();
    cfg = { pid, role: r.role, deviceId: r.deviceId, username: r.username, token: r.token, on: true };
    queue = []; // Puffer eines anderen Geräts nicht unter neuem Zugang senden
    saveQueue();
  }
  writeCfg({ ...cfg, on: true });
  status.error = null;
  await startWatcher();
}

export async function stopNative() {
  const cfg = readCfg();
  if (cfg) writeCfg({ ...cfg, on: false });
  if (watcherId) await Bg.removeWatcher({ id: watcherId }).catch(() => {});
  watcherId = null;
  status.running = false;
  emit();
  void flush(); // Reste noch senden
}

/** Zugang verwerfen (z. B. nach Widerruf) – beim nächsten Einschalten neu registrieren. */
export async function resetNative() {
  await stopNative();
  writeCfg(null);
  queue = [];
  saveQueue();
  emit();
}

export const openLocationSettings = () => Bg.openSettings();
