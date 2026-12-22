import type { Db } from "./db";
import { sha256 } from "./auth";
import { getProject, projectClock } from "./repo";

export interface IngestDevice {
  id: string;
  projectId: string;
  role: "rider" | "vehicle";
  trackingEnabled: boolean;
  isDemo: boolean;
}

/** Gerät anhand Token (gehasht gespeichert) finden. Widerrufene Geräte werden abgelehnt. */
export async function deviceByToken(db: Db, token: string, username?: string | null): Promise<IngestDevice | null> {
  // Leerzeichen am Rand (beim Abtippen am Handy häufig) ignorieren
  token = (token ?? "").trim();
  if (!token || token.length < 16 || token.length > 200) return null;
  const r = await db.one<{ id: string; project_id: string; role: "rider" | "vehicle"; tracking_enabled: boolean; ingest_username: string }>(
    `select id, project_id, role, tracking_enabled, ingest_username from devices where token_hash=$1 and revoked_at is null`,
    [sha256(token)],
  );
  if (!r) return null;
  // Das Token (zufällig, nur gehasht gespeichert) ist das eigentliche Geheimnis. Ein falsch abgetippter
  // Benutzername wird deshalb nicht abgelehnt, sondern nur gemeldet.
  if (username && r.ingest_username !== username.trim()) console.warn(`[tracker] Benutzername passt nicht zum Token (erwartet "${r.ingest_username}") – Token gültig, angenommen`);
  const p = await getProject(db, r.project_id);
  return { id: r.id, projectId: r.project_id, role: r.role, trackingEnabled: r.tracking_enabled, isDemo: !!p?.isDemo };
}

export async function receivedNow(db: Db, projectId: string) {
  const p = await getProject(db, projectId);
  return p ? (await projectClock(db, p)).now : Date.now();
}
