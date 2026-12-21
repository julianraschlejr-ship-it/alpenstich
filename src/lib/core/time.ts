/** Zeitdarstellung immer in Europe/Zurich, Schweizer Schreibweise. */
export const TZ = "Europe/Zurich";
const LOCALE = "de-CH";

const fmtTime = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fmtTimeS = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const fmtDay = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit" });
const fmtDate = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtFull = new Intl.DateTimeFormat(LOCALE, {
  timeZone: TZ,
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** Kalendertag (YYYY-MM-DD) in Zürich. */
export function zurichDayKey(ms: number): string {
  const parts = fmtDate.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function formatClock(ms: number | null | undefined, seconds = false): string {
  if (ms == null || !Number.isFinite(ms)) return "–";
  return (seconds ? fmtTimeS : fmtTime).format(new Date(ms));
}

export function formatFull(ms: number | null | undefined): string {
  if (ms == null) return "–";
  return fmtFull.format(new Date(ms));
}

/** Tagesdifferenz zweier Zeitpunkte bezogen auf den Zürcher Kalender. */
export function dayOffset(ms: number, refMs: number): number {
  const a = Date.parse(zurichDayKey(ms) + "T00:00:00Z");
  const b = Date.parse(zurichDayKey(refMs) + "T00:00:00Z");
  return Math.round((a - b) / 86400000);
}

/**
 * Uhrzeit mit Kennzeichnung bei Datumswechsel: "00:40 (+1, So 11.07.)".
 * refMs ist i.d.R. "jetzt" oder der Start.
 */
export function formatEta(ms: number | null | undefined, refMs: number): string {
  if (ms == null || !Number.isFinite(ms)) return "–";
  const off = dayOffset(ms, refMs);
  const t = fmtTime.format(new Date(ms));
  if (off === 0) return t;
  return `${t} (${off > 0 ? "+" : ""}${off}, ${fmtDay.format(new Date(ms))})`;
}

export function formatDay(ms: number): string {
  return fmtDay.format(new Date(ms));
}

/** "vor 22 Sekunden", "vor 3 Min.", "vor 1 Std. 05 Min." */
export function formatAge(fromMs: number | null | undefined, nowMs: number): string {
  if (fromMs == null) return "nie";
  const s = Math.round((nowMs - fromMs) / 1000);
  if (s < -30) return "Zeit in der Zukunft (Uhr prüfen)";
  if (s < 5) return "gerade eben";
  if (s < 60) return `vor ${s} Sekunden`;
  const m = Math.floor(s / 60);
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.floor(m / 60);
  if (h < 48) return `vor ${h} Std. ${String(m % 60).padStart(2, "0")} Min.`;
  return `vor ${Math.floor(h / 24)} Tagen`;
}

/** Dauer "2 h 05 min" / "12 min" / "45 s". Negative Dauern mit "−". */
export function formatDuration(seconds: number | null | undefined, withSign = false): string {
  if (seconds == null || !Number.isFinite(seconds)) return "–";
  const sign = seconds < 0 ? "−" : withSign ? "+" : "";
  const s = Math.abs(Math.round(seconds));
  if (s < 60) return `${sign}${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${sign}${m} min`;
  return `${sign}${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** Schweizer Zahlformat: 1'234,5 → de-CH verwendet Apostroph als Tausendertrennzeichen. */
const nf1 = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
export function km(m: number | null | undefined, digits: 0 | 1 = 1): string {
  if (m == null || !Number.isFinite(m)) return "–";
  return `${(digits === 1 ? nf1 : nf0).format(m / 1000)} km`;
}
export function meters(m: number | null | undefined): string {
  if (m == null || !Number.isFinite(m)) return "–";
  return `${nf0.format(m)} m`;
}
export function num0(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "–";
  return nf0.format(n);
}
