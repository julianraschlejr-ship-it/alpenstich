import type { LatLon } from "./geo";
import type { RouteIndex } from "./route";

/**
 * Vorsichtige Zuordnung der Fahrerposition zum GPX-Verlauf.
 *
 * Grundsätze:
 *  - Fortschritt bewegt sich nur innerhalb eines physikalisch plausiblen Fensters.
 *  - Bei Schleifen/parallelen Strassen wird der Kandidat nahe dem bisherigen km bevorzugt.
 *  - Bei schlechter Genauigkeit, Abweichung oder unplausibler Position wird der km eingefroren.
 *  - Ein einzelner Ausreisser verändert den Fortschritt nicht.
 *  - Mehrere konsistente Positionen ausserhalb des Fensters ergeben nur einen
 *    RESYNC-VORSCHLAG, den die Crew bestätigen muss (protokolliert).
 */
export type MatchState =
  | "ok" // sicher zugeordnet
  | "ungenau" // GPS-Genauigkeit zu schlecht – km eingefroren
  | "abseits" // deutlich neben der GPX – km eingefroren
  | "unplausibel" // Sprung ausserhalb des Plausibilitätsfensters – ignoriert
  | "resync" // mehrfach konsistente Abweichung – manuelle Bestätigung nötig
  | "manuell" // manuell durch Crew gesetzt
  | "unbekannt";

export interface ProgressState {
  m: number; // Renn-Distanz in Metern entlang der GPX
  at: number; // Zeit (ms) der Position, auf der m beruht
  state: MatchState;
  offTrackM: number | null;
  accuracyM: number | null;
  /** zuletzt gesehene, nicht übernommene Kandidaten (für Resync) */
  pending?: Array<{ m: number; at: number }>;
  suggestedM?: number | null;
}

export interface MatchConfig {
  maxSpeedMps: number; // höchste plausible Geschwindigkeit entlang Route
  backTolM: number; // erlaubtes GPS-Zittern rückwärts
  offTrackBaseM: number; // Basis-Schwelle für "abseits"
  maxAccuracyM: number; // schlechtere Genauigkeit → "ungenau"
  searchM: number; // Suchradius um die Position
  resyncCount: number; // konsistente Fixes bis Resync-Vorschlag
}

export const DEFAULT_MATCH: MatchConfig = {
  maxSpeedMps: 25, // 90 km/h Abfahrt als Obergrenze
  backTolM: 250,
  offTrackBaseM: 80,
  maxAccuracyM: 120,
  searchM: 2500,
  resyncCount: 3,
};

export interface Fix extends LatLon {
  at: number; // Gerätezeit ms
  accuracyM?: number | null;
}

export function matchProgress(
  route: RouteIndex,
  prev: ProgressState | null,
  fix: Fix,
  cfg: MatchConfig = DEFAULT_MATCH,
): ProgressState {
  const acc = fix.accuracyM ?? null;
  const offTrackLimit = Math.max(cfg.offTrackBaseM, (acc ?? 0) * 2);
  const cands = route.candidates(fix, cfg.searchM);
  const nearest = cands[0] ?? route.nearest(fix);
  const offTrackM = nearest ? nearest.distM : null;

  // Kein Vorzustand: nächstgelegenen Kandidaten wählen, bei Mehrdeutigkeit den kleinsten km.
  if (!prev || prev.state === "unbekannt") {
    if (!nearest || nearest.distM > offTrackLimit * 3)
      return { m: prev?.m ?? 0, at: fix.at, state: "unbekannt", offTrackM, accuracyM: acc };
    const close = cands.filter((c) => c.distM <= nearest.distM + 30);
    const pick = close.length > 1 ? close.reduce((a, b) => (a.m < b.m ? a : b)) : nearest;
    return {
      m: pick.m,
      at: fix.at,
      state: acc != null && acc > cfg.maxAccuracyM ? "ungenau" : pick.distM > offTrackLimit ? "abseits" : "ok",
      offTrackM: pick.distM,
      accuracyM: acc,
    };
  }

  if (fix.at <= prev.at) {
    // Nachtrag oder Duplikat: Fortschritt wird niemals durch ältere Daten verändert.
    return prev;
  }

  if (acc != null && acc > cfg.maxAccuracyM) return { ...prev, state: "ungenau", offTrackM, accuracyM: acc, at: prev.at };

  const dt = (fix.at - prev.at) / 1000;
  const maxFwd = cfg.maxSpeedMps * dt + (acc ?? 20) + 150;
  const inWindow = cands.filter((c) => c.m >= prev.m - cfg.backTolM - (acc ?? 0) && c.m <= prev.m + maxFwd);

  if (inWindow.length) {
    // Bevorzugt kleinster Abstand, leichte Strafe für grosse km-Sprünge (Schleifen!)
    const best = inWindow.reduce((a, b) => {
      const ca = a.distM + Math.abs(a.m - prev.m) * 0.01;
      const cb = b.distM + Math.abs(b.m - prev.m) * 0.01;
      return ca <= cb ? a : b;
    });
    if (best.distM > offTrackLimit) {
      return { m: prev.m, at: prev.at, state: "abseits", offTrackM: best.distM, accuracyM: acc, pending: [] };
    }
    // monoton: kleines Zurückzittern nicht übernehmen
    const m = Math.max(prev.m, best.m);
    return { m, at: fix.at, state: "ok", offTrackM: best.distM, accuracyM: acc, pending: [] };
  }

  // Ausserhalb des Fensters
  if (!nearest || nearest.distM > offTrackLimit) {
    return { ...prev, state: "abseits", offTrackM, accuracyM: acc, at: prev.at };
  }
  const pending = [...(prev.pending ?? []), { m: nearest.m, at: fix.at }].slice(-cfg.resyncCount);
  const consistent =
    pending.length >= cfg.resyncCount &&
    pending.every((p, i) => {
      if (i === 0) return true;
      const q = pending[i - 1];
      const dts = (p.at - q.at) / 1000;
      return p.m >= q.m - cfg.backTolM && p.m <= q.m + cfg.maxSpeedMps * dts + 300;
    });
  return {
    ...prev,
    state: consistent ? "resync" : "unplausibel",
    offTrackM,
    accuracyM: acc,
    pending,
    suggestedM: consistent ? pending[pending.length - 1].m : null,
  };
}

export function manualProgress(m: number, at: number): ProgressState {
  return { m, at, state: "manuell", offTrackM: null, accuracyM: null, pending: [] };
}

export const MATCH_STATE_LABEL: Record<MatchState, string> = {
  ok: "sicher zugeordnet",
  ungenau: "GPS ungenau – km eingefroren",
  abseits: "neben der GPX – km eingefroren",
  unplausibel: "unplausible Position ignoriert",
  resync: "Abweichung bestätigen?",
  manuell: "manuell gesetzt",
  unbekannt: "unbekannt",
};
