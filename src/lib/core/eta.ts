import type { RouteIndex } from "./route";

/**
 * Fahrer-ETA-Modell (bewusst einfach, transparent und konfigurierbar).
 *
 * Zeit pro Abschnitt (1 km):
 *   Anstieg   t = d / v_flach + Höhenmeter / VAM
 *   Abfahrt   t = d / min(v_abfahrt_max, v_flach · (1 + 8·|Steigung|))
 *   flach     t = d / v_flach
 * multipliziert mit:
 *   - Kalibrierfaktor aus den letzten plausiblen Bewegungsabschnitten (gemessen / Modell)
 *   - Ermüdungsfaktor (+x % pro Stunde Fahrzeit)
 * plus geplante Stopdauern an aktiven Zwischenstopps.
 * KEIN "Gesamtschnitt × Reststrecke".
 */
export interface RiderParams {
  flatSpeedKmh: number;
  vamMPerH: number;
  descentMaxKmh: number;
  fatiguePctPerHour: number;
  uncertaintyBasePct: number;
  /** Zuwachs der Unsicherheit: ± base + x · √(Stunden voraus) */
  uncertaintyPerHourPct: number;
}
export const DEFAULT_RIDER_PARAMS: RiderParams = {
  flatSpeedKmh: 33,
  vamMPerH: 1050,
  descentMaxKmh: 55,
  fatiguePctPerHour: 0.8,
  uncertaintyBasePct: 5,
  uncertaintyPerHourPct: 4,
};

export function chunkTimeS(dM: number, gainM: number, grade: number, p: RiderParams): number {
  const vFlat = p.flatSpeedKmh / 3.6;
  if (grade >= 0.01) return dM / vFlat + (gainM * 3600) / p.vamMPerH;
  if (grade <= -0.03) {
    const v = Math.min(p.descentMaxKmh / 3.6, vFlat * (1 + 8 * Math.abs(grade)));
    return dM / v;
  }
  return dM / vFlat;
}

/** Reine Modell-Fahrzeit (ohne Kalibrierung/Ermüdung) zwischen zwei Distanzen. */
export function modelTimeS(route: RouteIndex, fromM: number, toM: number, p: RiderParams, chunkM = 1000): number {
  if (toM <= fromM) return 0;
  let t = 0;
  for (let s = fromM; s < toM; s += chunkM) {
    const e = Math.min(toM, s + chunkM);
    const e0 = route.eleAt(s);
    const e1 = route.eleAt(e);
    const dEle = e0 != null && e1 != null ? e1 - e0 : 0;
    const d = e - s;
    t += chunkTimeS(d, Math.max(0, dEle), dEle / Math.max(1, d), p);
  }
  return t;
}

export interface ProgressSample {
  m: number;
  at: number; // ms
}

/**
 * Kalibrierfaktor aus den letzten Bewegungsabschnitten.
 * Intervalle ohne Fortschritt (Stopps) werden ignoriert, damit Pausen das Tempo nicht verfälschen.
 */
export function calibrate(
  route: RouteIndex,
  samples: ProgressSample[],
  p: RiderParams,
  windowMs = 60 * 60 * 1000,
): { ratio: number; coveredM: number; weight: number } {
  if (samples.length < 2) return { ratio: 1, coveredM: 0, weight: 0 };
  const sorted = [...samples].sort((a, b) => a.at - b.at);
  const endAt = sorted[sorted.length - 1].at;
  const recent = sorted.filter((s) => s.at >= endAt - windowMs);
  let actual = 0;
  let model = 0;
  let covered = 0;
  for (let i = 1; i < recent.length; i++) {
    const dM = recent[i].m - recent[i - 1].m;
    const dt = (recent[i].at - recent[i - 1].at) / 1000;
    if (dt <= 0 || dt > 600) continue; // Lücken (Funkloch) nicht werten
    if (dM < 20 || dM / dt < 1.5) continue; // stehend
    actual += dt;
    model += modelTimeS(route, recent[i - 1].m, recent[i].m, p, 250);
    covered += dM;
  }
  if (model <= 0) return { ratio: 1, coveredM: 0, weight: 0 };
  const obs = Math.min(1.8, Math.max(0.6, actual / model));
  const weight = Math.min(1, covered / 20000);
  return { ratio: 1 + (obs - 1) * weight, coveredM: covered, weight };
}

export interface EtaInput {
  route: RouteIndex;
  fromM: number;
  fromAt: number; // Zeit der Position, auf der fromM beruht
  now: number;
  rideElapsedS: number; // bisherige Fahrzeit (für Ermüdung)
  ratio: number;
  params: RiderParams;
  /** aktive Zwischenstopps vor dem Ziel: Pausendauer in s */
  pauses: Array<{ m: number; durationS: number }>;
  /** zusätzliche Unsicherheit (z. B. veraltete Position, unsichere Zuordnung) */
  extraUncertaintyPct?: number;
  /** verbleibende Standzeit, falls Fahrer gerade steht */
  remainingStopS?: number;
}

export interface Eta {
  mid: number;
  low: number;
  high: number;
  movingS: number;
  pauseS: number;
  uncertaintyPct: number;
}

export function riderEta(input: EtaInput, toM: number): Eta {
  const { route, fromM, params: p } = input;
  let t = 0;
  let elapsedH = input.rideElapsedS / 3600;
  for (let s = fromM; s < toM; s += 1000) {
    const e = Math.min(toM, s + 1000);
    const base = modelTimeS(route, s, e, p, 1000);
    const fat = 1 + (p.fatiguePctPerHour / 100) * elapsedH;
    const dt = base * input.ratio * fat;
    t += dt;
    elapsedH += dt / 3600;
  }
  const pauseS =
    input.pauses.filter((x) => x.m > fromM && x.m < toM).reduce((a, x) => a + x.durationS, 0) +
    (input.remainingStopS ?? 0);
  const total = t + pauseS;
  const hoursAhead = total / 3600;
  const pct = p.uncertaintyBasePct + p.uncertaintyPerHourPct * Math.sqrt(hoursAhead) + (input.extraUncertaintyPct ?? 0);
  const base = input.fromAt;
  const mid = base + total * 1000;
  let low = base + total * (1 - (pct / 100) * 0.6) * 1000;
  const high = base + total * (1 + pct / 100) * 1000;
  // Eine ETA, die in der Vergangenheit liegt, obwohl der Fahrer nicht da ist, ist mindestens "jetzt".
  low = Math.max(low, input.now);
  return { mid: Math.max(mid, input.now), low, high: Math.max(high, input.now), movingS: t, pauseS, uncertaintyPct: pct };
}

/* ------------------------------------------------------------------ */
/* Crew-Vorsprung                                                      */
/* ------------------------------------------------------------------ */

export type CrewStatus = "voraus" | "knapp" | "zu_spaet" | "unbekannt";
export const CREW_STATUS_LABEL: Record<CrewStatus, string> = {
  voraus: "Crew rechtzeitig voraus",
  knapp: "knapp",
  zu_spaet: "Crew zu spät",
  unbekannt: "unbekannt (keine Autostrecke)",
};

export interface CrewInput {
  now: number;
  riderEta: Eta | null;
  /** Fahrzeit Auto → Parkplatz in s (vom Routingdienst); null = unbekannt */
  carDurationS: number | null;
  /** Auto bereits am Parkplatz seit (ms) */
  carArrivedAt: number | null;
  prepS: number;
  okBufferS?: number; // ab diesem Puffer "voraus"
  safetyS?: number; // Sicherheitsreserve für Abfahrtsempfehlung
}
export interface CrewAssessment {
  carEta: number | null;
  readyAt: number | null;
  bufferS: number | null;
  status: CrewStatus;
  recommendedDepartureAt: number | null;
  departNow: boolean;
}

export function assessCrew(c: CrewInput): CrewAssessment {
  const okBuffer = c.okBufferS ?? 600;
  const safety = c.safetyS ?? 300;
  let carEta: number | null = null;
  if (c.carArrivedAt != null) carEta = c.carArrivedAt;
  else if (c.carDurationS != null) carEta = c.now + c.carDurationS * 1000;
  if (carEta == null || !c.riderEta)
    return { carEta, readyAt: null, bufferS: null, status: "unbekannt", recommendedDepartureAt: null, departNow: false };
  const readyAt = c.carArrivedAt != null ? Math.max(c.carArrivedAt + c.prepS * 1000, c.now) : carEta + c.prepS * 1000;
  // konservativ: frühestmögliche Fahrerankunft
  const bufferS = (c.riderEta.low - readyAt) / 1000;
  const status: CrewStatus = bufferS >= okBuffer ? "voraus" : bufferS >= 0 ? "knapp" : "zu_spaet";
  const recommendedDepartureAt =
    c.carArrivedAt != null || c.carDurationS == null
      ? null
      : c.riderEta.low - (c.prepS + c.carDurationS + safety) * 1000;
  return {
    carEta,
    readyAt,
    bufferS,
    status,
    recommendedDepartureAt,
    departNow: recommendedDepartureAt != null && recommendedDepartureAt <= c.now,
  };
}

/**
 * Einmalige Vorausberechnung ab aktueller Position; liefert ETA-Funktion für beliebige Ziel-Distanzen.
 * (Gleiches Modell wie riderEta, aber effizient für viele Stopps.)
 */
export function makeEtaFn(input: EtaInput, maxM: number): (toM: number) => Eta | null {
  const { route, fromM, params: p } = input;
  const marks: Array<{ m: number; t: number }> = [{ m: fromM, t: 0 }];
  let t = 0;
  let elapsedH = input.rideElapsedS / 3600;
  for (let s = fromM; s < maxM; s += 1000) {
    const e = Math.min(maxM, s + 1000);
    const dt = modelTimeS(route, s, e, p, 1000) * input.ratio * (1 + (p.fatiguePctPerHour / 100) * elapsedH);
    t += dt;
    elapsedH += dt / 3600;
    marks.push({ m: e, t });
  }
  return (toM: number) => {
    if (toM < fromM - 1) return null;
    let moving = 0;
    if (toM > fromM) {
      const i = Math.min(marks.length - 1, Math.max(1, Math.ceil((toM - fromM) / 1000)));
      const a = marks[i - 1];
      const b = marks[i];
      const f = b.m > a.m ? (toM - a.m) / (b.m - a.m) : 1;
      moving = a.t + (b.t - a.t) * Math.max(0, Math.min(1, f));
    }
    const pauseS =
      input.pauses.filter((x) => x.m > fromM + 1 && x.m < toM - 1).reduce((acc, x) => acc + x.durationS, 0) + (input.remainingStopS ?? 0);
    const total = moving + pauseS;
    const pct = p.uncertaintyBasePct + p.uncertaintyPerHourPct * Math.sqrt(total / 3600) + (input.extraUncertaintyPct ?? 0);
    const mid = input.fromAt + total * 1000;
    return {
      mid: Math.max(mid, input.now),
      low: Math.max(input.fromAt + total * (1 - (pct / 100) * 0.6) * 1000, input.now),
      high: Math.max(input.fromAt + total * (1 + pct / 100) * 1000, input.now),
      movingS: moving,
      pauseS,
      uncertaintyPct: pct,
    };
  };
}
