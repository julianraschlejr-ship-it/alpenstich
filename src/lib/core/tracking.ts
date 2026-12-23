import { haversineM, isValidLatLon } from "./geo";

export type DeviceRole = "rider" | "vehicle";
export type TrackingSource = "owntracks" | "traccar" | "browser" | "simulation" | "app";
export type LiveStatus = "LIVE" | "VERZÖGERT" | "OFFLINE" | "UNBEKANNT";

export interface Thresholds {
  delayedAfterS: number;
  offlineAfterS: number;
}
export const DEFAULT_THRESHOLDS: Thresholds = { delayedAfterS: 120, offlineAfterS: 300 };

export interface RawFix {
  lat: number;
  lon: number;
  deviceTime: number; // ms epoch (Gerätezeit)
  accuracyM?: number | null;
  speedMps?: number | null;
  headingDeg?: number | null;
  altitudeM?: number | null;
  batteryPct?: number | null;
}

export interface StoredFix extends RawFix {
  receivedAt: number;
}

export type FixFlag = "invalid" | "duplicate" | "jump" | "late" | "backfill" | "future_clock" | "low_accuracy";

export interface FixVerdict {
  accept: boolean; // für Historie & Fortschritt verwendbar
  updatesLatest: boolean; // verändert die "Jetzt"-Anzeige
  flags: FixFlag[];
  effectiveTime: number; // Zeit, mit der die Position einsortiert wird
  reason?: string;
}

export interface FixContext {
  latest: StoredFix | null; // neueste akzeptierte Position (nach Gerätezeit)
  sameTimeExists: boolean; // es gibt bereits einen Fix mit identischer Gerätezeit & Koordinate
  neighbourBefore: StoredFix | null; // letzter akzeptierter Fix vor deviceTime
  recentRejectedJumps: StoredFix[]; // jüngste als Sprung verworfene Fixes (für Reset)
}

export const MAX_SPEED_MPS: Record<DeviceRole, number> = { rider: 30, vehicle: 55 };
const CLOCK_SKEW_MS = 2 * 60 * 1000;
const BACKFILL_MS = 10 * 60 * 1000;

/** Normalisiert optionale Messwerte: unsinnige Werte werden zu null, nie zu erfundenen Zahlen. */
export function sanitize(fix: RawFix): RawFix {
  const n = (v: number | null | undefined, min: number, max: number) =>
    v == null || !Number.isFinite(v) || v < min || v > max ? null : v;
  return {
    ...fix,
    accuracyM: n(fix.accuracyM, 0, 100000),
    speedMps: n(fix.speedMps, 0, 120),
    headingDeg: n(fix.headingDeg, 0, 360),
    altitudeM: n(fix.altitudeM, -500, 9000),
    batteryPct: n(fix.batteryPct, 0, 100),
  };
}

/**
 * Bewertet einen eingehenden Fix. Pure Funktion – die Datenbankschicht liefert den Kontext.
 */
export function assessFix(role: DeviceRole, fix: RawFix, receivedAt: number, ctx: FixContext): FixVerdict {
  const flags: FixFlag[] = [];
  if (!isValidLatLon(fix.lat, fix.lon) || !Number.isFinite(fix.deviceTime)) {
    return { accept: false, updatesLatest: false, flags: ["invalid"], effectiveTime: receivedAt, reason: "Ungültige Koordinaten oder Zeit" };
  }
  let t = fix.deviceTime;
  if (t > receivedAt + CLOCK_SKEW_MS) {
    // Gerätezeit liegt in der Zukunft – Empfangszeit verwenden, aber kennzeichnen.
    flags.push("future_clock");
    t = receivedAt;
  }
  if (ctx.sameTimeExists) {
    return { accept: false, updatesLatest: false, flags: ["duplicate"], effectiveTime: t, reason: "Doppelte Meldung" };
  }
  if ((fix.accuracyM ?? 0) > 500) flags.push("low_accuracy");
  if (receivedAt - t > BACKFILL_MS) flags.push("backfill");

  const isLate = ctx.latest != null && t <= ctx.latest.deviceTime;
  if (isLate) flags.push("late");

  // Sprungprüfung gegen den zeitlich vorhergehenden akzeptierten Fix
  const ref = ctx.neighbourBefore;
  if (ref) {
    const d = haversineM(ref, fix);
    const dt = Math.max(1, (t - ref.deviceTime) / 1000);
    const tol = (fix.accuracyM ?? 30) + (ref.accuracyM ?? 30) + 300;
    if (d > tol && d / dt > MAX_SPEED_MPS[role]) {
      // Mehrere konsistente "Sprünge" hintereinander ⇒ vorheriger Fix war vermutlich falsch:
      const jumps = ctx.recentRejectedJumps.filter((j) => j.deviceTime < t).slice(-2);
      const consistent =
        jumps.length >= 2 &&
        jumps.every((j, i) => {
          const next = i === jumps.length - 1 ? { ...fix, deviceTime: t } : jumps[i + 1];
          const dd = haversineM(j, next);
          const ddt = Math.max(1, (next.deviceTime - j.deviceTime) / 1000);
          return dd / ddt <= MAX_SPEED_MPS[role] || dd < 300;
        });
      if (!consistent) {
        return {
          accept: false,
          updatesLatest: false,
          flags: [...flags, "jump"],
          effectiveTime: t,
          reason: `Unrealistischer Sprung (${Math.round(d)} m in ${Math.round(dt)} s)`,
        };
      }
    }
  }
  return { accept: true, updatesLatest: !isLate, flags, effectiveTime: t };
}

/** Live-Zustand aus dem ALTER der Position (Gerätezeit), nicht aus der Empfangszeit. */
export function liveStatus(
  lastDeviceTime: number | null | undefined,
  now: number,
  th: Thresholds = DEFAULT_THRESHOLDS,
  trackingEnabled = true,
): LiveStatus {
  if (lastDeviceTime == null || !trackingEnabled) return "UNBEKANNT";
  const age = (now - lastDeviceTime) / 1000;
  if (age < -CLOCK_SKEW_MS / 1000) return "UNBEKANNT";
  if (age <= th.delayedAfterS) return "LIVE";
  if (age <= th.offlineAfterS) return "VERZÖGERT";
  return "OFFLINE";
}

/** Zeit in Bewegung aus einer Fix-Folge (sortiert). Lücken > maxGap zählen nicht. */
export function movingTimeS(fixes: Array<{ lat: number; lon: number; deviceTime: number }>, minSpeed = 1.5, maxGapS = 300) {
  let moving = 0;
  for (let i = 1; i < fixes.length; i++) {
    const dt = (fixes[i].deviceTime - fixes[i - 1].deviceTime) / 1000;
    if (dt <= 0 || dt > maxGapS) continue;
    const v = haversineM(fixes[i - 1], fixes[i]) / dt;
    if (v >= minSpeed) moving += dt;
  }
  return moving;
}
