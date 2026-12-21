import crypto from "node:crypto";
import type { Db } from "./db";

/**
 * Ersteinrichtung im Browser (statt Kommandozeile): nur solange es noch kein echtes Projekt mit
 * Admin gibt UND der Betreiber ein SETUP_TOKEN gesetzt hat. Danach ist /setup dauerhaft gesperrt.
 */
export async function setupNeeded(db: Db): Promise<boolean> {
  const r = await db.one<{ n: number }>(
    `select count(*)::int as n from memberships m join projects p on p.id=m.project_id
      where m.role='admin' and not p.is_demo and m.revoked_at is null`,
  );
  return (r?.n ?? 0) === 0;
}

export function setupTokenConfigured(): boolean {
  return (process.env.SETUP_TOKEN ?? "").trim().length >= 12;
}

/** Vergleich in konstanter Zeit (über Hashes, damit die Länge nichts verrät). */
export function setupTokenMatches(given: string): boolean {
  const want = (process.env.SETUP_TOKEN ?? "").trim();
  if (want.length < 12) return false;
  const a = crypto.createHash("sha256").update(given.trim()).digest();
  const b = crypto.createHash("sha256").update(want).digest();
  return crypto.timingSafeEqual(a, b);
}
