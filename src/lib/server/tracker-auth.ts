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
  // Benutzername wird deshalb angenommen und nur gemeldet – AUSSER er gehört zu einem anderen Gerät
  // (z. B. Fahrer-Token im Auto-Handy): dann ablehnen, damit Positionen nie beim falschen Gerät landen.
  const given = username?.trim();
  if (given && r.ingest_username !== given) {
    const other = await db.one<{ id: string }>(`select id from devices where ingest_username=$1 and id<>$2`, [given, r.id]);
    if (other) return null;
    console.warn(`[tracker] Benutzername "${given.slice(0, 40)}" passt nicht (richtig wäre "${r.ingest_username}") – Token gültig, Position angenommen`);
  }
  const p = await getProject(db, r.project_id);
  return { id: r.id, projectId: r.project_id, role: r.role, trackingEnabled: r.tracking_enabled, isDemo: !!p?.isDemo };
}

export async function receivedNow(db: Db, projectId: string) {
  const p = await getProject(db, projectId);
  return p ? (await projectClock(db, p)).now : Date.now();
}
