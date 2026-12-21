import crypto from "node:crypto";
import type { Db } from "./db";
import { can, membershipActive, type Permission, type Role } from "@/lib/core/permissions";

export const SESSION_COOKIE = "ar_session";
const SESSION_DAYS = 14;

export function sha256(s: string) {
  return crypto.createHash("sha256").update(s).digest("hex");
}
export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}
export function verifyPassword(pw: string, stored: string | null): boolean {
  if (!stored) return false;
  const [alg, N, r, p, salt, hash] = stored.split("$");
  if (alg !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const got = crypto.scryptSync(pw, Buffer.from(salt, "base64"), expected.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(expected, got);
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  isGuest: boolean;
}

export async function createSession(db: Db, userId: string, days = SESSION_DAYS): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + days * 86400000);
  await db.query(`insert into sessions(user_id, token_hash, expires_at) values ($1,$2,$3)`, [userId, sha256(token), expiresAt]);
  return { token, expiresAt };
}

export async function userFromToken(db: Db, token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  const row = await db.one<{ id: string; email: string; display_name: string; is_guest: boolean }>(
    `select u.id, u.email, u.display_name, u.is_guest from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [sha256(token)],
  );
  return row ? { id: row.id, email: row.email, displayName: row.display_name, isGuest: row.is_guest } : null;
}

export async function destroySession(db: Db, token: string) {
  await db.query(`delete from sessions where token_hash = $1`, [sha256(token)]);
}

export interface Membership {
  projectId: string;
  role: Role;
  phone: string | null;
  expiresAt: number | null;
}

export async function getMembership(db: Db, userId: string, projectId: string): Promise<Membership | null> {
  const m = await db.one<{ role: Role; phone: string | null; expires_at: Date | null; revoked_at: Date | null }>(
    `select role, phone, expires_at, revoked_at from memberships where user_id=$1 and project_id=$2`,
    [userId, projectId],
  );
  if (!m) return null;
  if (!membershipActive({ expiresAt: m.expires_at?.getTime() ?? null, revokedAt: m.revoked_at?.getTime() ?? null }, Date.now()))
    return null;
  return { projectId, role: m.role, phone: m.phone, expiresAt: m.expires_at?.getTime() ?? null };
}

export class AuthError extends Error {
  constructor(
    public status: 401 | 403,
    message: string,
  ) {
    super(message);
  }
}

/** Zentrale Zugriffskontrolle: jede projektbezogene API-Route ruft dies auf. */
export async function authorize(db: Db, user: SessionUser | null, projectId: string, perm: Permission) {
  if (!user) throw new AuthError(401, "Nicht angemeldet");
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw new AuthError(403, "Kein Zugriff");
  const m = await getMembership(db, user.id, projectId);
  if (!m) throw new AuthError(403, "Kein Zugriff auf dieses Projekt");
  if (!can(m.role, perm)) throw new AuthError(403, "Für diese Aktion fehlt die Berechtigung");
  return m;
}
