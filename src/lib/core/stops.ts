import type { LatLon } from "./geo";

export type StopStatus = "draft" | "review" | "confirmed" | "skipped" | "done";
export type StopKind = "planned" | "optional" | "fallback";
export type PinPrecision = "none" | "approx" | "verified" | "demo";

export const STOP_STATUS_LABEL: Record<StopStatus, string> = {
  draft: "Entwurf",
  review: "zu prüfen",
  confirmed: "bestätigt",
  skipped: "ausgelassen",
  done: "abgeschlossen",
};
export const STOP_KIND_LABEL: Record<StopKind, string> = {
  planned: "geplant",
  optional: "optional",
  fallback: "Fallback",
};
export const PRECISION_LABEL: Record<PinPrecision, string> = {
  none: "kein Pin",
  approx: "ungefähr – nicht vor Ort geprüft",
  verified: "vor Ort geprüft",
  demo: "FIKTIV (Demo)",
};

export interface StopLike {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  kind: StopKind;
  status: StopStatus;
  active: boolean;
  plannedKm: number;
  routeM: number | null; // Renn-Distanz des Treffpunkts entlang aktiver GPX
  rider: LatLon | null;
  riderPrecision: PinPrecision;
  parking: LatLon | null;
  parkingPrecision: PinPrecision;
  maxStopMin: number;
  fallbackStopId: string | null;
}

/** Ein Stopp darf nur "bestätigt" werden, wenn Parkpin UND Fahrer-Treffpunkt vorhanden sind. */
export function canConfirm(s: Pick<StopLike, "rider" | "parking">): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!s.parking) missing.push("Parkplatz-Einfahrt (Auto-Pin)");
  if (!s.rider) missing.push("Fahrer-Treffpunkt");
  return { ok: missing.length === 0, missing };
}

const TRANSITIONS: Record<StopStatus, StopStatus[]> = {
  draft: ["review", "confirmed", "skipped"],
  review: ["draft", "confirmed", "skipped"],
  confirmed: ["review", "skipped", "done"],
  skipped: ["review", "confirmed", "draft"],
  done: ["confirmed"],
};

export function validateTransition(s: StopLike, to: StopStatus): string | null {
  if (s.status === to) return null;
  if (!TRANSITIONS[s.status].includes(to)) return `Wechsel von „${STOP_STATUS_LABEL[s.status]}“ zu „${STOP_STATUS_LABEL[to]}“ ist nicht erlaubt.`;
  if (to === "confirmed") {
    const c = canConfirm(s);
    if (!c.ok) return `Nicht bestätigbar – es fehlt: ${c.missing.join(", ")}.`;
  }
  return null;
}

/** Distanz des Stopps entlang Route (m): bevorzugt aus Pin-Projektion, sonst Planungs-km. */
export const stopM = (s: Pick<StopLike, "routeM" | "plannedKm">) => s.routeM ?? s.plannedKm * 1000;

/** Für die Einsatzsteuerung nutzbar: aktiv, bestätigt, mit Pins. */
export const isUsable = (s: StopLike) => s.active && s.status === "confirmed" && !!s.parking && !!s.rider;

/** Nächster anzufahrender Stopp nach Fahrer-Fortschritt. */
export function nextStop<T extends StopLike>(stops: T[], riderM: number, toleranceM = 150): T | null {
  return (
    [...stops]
      .filter((s) => isUsable(s) && stopM(s) > riderM - toleranceM)
      .sort((a, b) => stopM(a) - stopM(b))[0] ?? null
  );
}

/** Bestätigt mit beiden Pins – unabhängig davon, ob als Fallback (inaktiv) hinterlegt. */
export const isConfirmedPinned = (s: StopLike) => s.status === "confirmed" && !!s.parking && !!s.rider;

/**
 * Folgende bestätigte Alternative nach einem Stopp (zuerst explizite Fallback-Zuordnung,
 * sonst der nächste bestätigte Stopp – auch ein noch inaktiver Fallback).
 */
export function alternativeAfter<T extends StopLike>(stops: T[], stop: T): T | null {
  if (stop.fallbackStopId) {
    const f = stops.find((s) => s.id === stop.fallbackStopId);
    if (f && isConfirmedPinned(f)) return f;
  }
  return (
    [...stops]
      .filter((s) => s.id !== stop.id && isConfirmedPinned(s) && stopM(s) > stopM(stop))
      .sort((a, b) => stopM(a) - stopM(b))[0] ?? null
  );
}

/** Reihenfolge der aktiven, nutzbaren Stopps (für Autoroute). */
export function crewSequence<T extends StopLike>(stops: T[]): T[] {
  return stops.filter(isUsable).sort((a, b) => stopM(a) - stopM(b));
}

/** Lange Abschnitte ohne Support finden ("letzter sicherer Support vor langem Abschnitt"). */
export function longGaps<T extends StopLike>(stops: T[], totalM: number, minGapM = 60000): Array<{ before: T | null; gapM: number; fromM: number; toM: number }> {
  const seq = crewSequence(stops);
  const out: Array<{ before: T | null; gapM: number; fromM: number; toM: number }> = [];
  let prevM = 0;
  let prev: T | null = null;
  for (const s of [...seq, null]) {
    const m = s ? stopM(s) : totalM;
    if (m - prevM >= minGapM) out.push({ before: prev, gapM: m - prevM, fromM: prevM, toM: m });
    prevM = m;
    prev = s;
  }
  return out;
}
