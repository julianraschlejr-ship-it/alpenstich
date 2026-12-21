import { NextResponse } from "next/server";
import { z } from "zod";
import { api, body, ApiError, sessionCookie } from "@/lib/server/http";
import { createSession, destroySession, SESSION_COOKIE, verifyPassword } from "@/lib/server/auth";
import { rateLimit, audit } from "@/lib/server/infra";

export const runtime = "nodejs";

export const POST = api<{ action: string }>(async ({ db, req, ip, user }, { action }) => {
  if (action === "login") {
    rateLimit(`login:${ip}`, 10, 10);
    const b = await body(req, z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }));
    const u = await db.one<{ id: string; password_hash: string | null; display_name: string }>(`select id, password_hash, display_name from users where email=$1 and not is_guest`, [b.email.toLowerCase()]);
    if (!u || !verifyPassword(b.password, u.password_hash)) throw new ApiError(401, "E-Mail oder Passwort falsch");
    const s = await createSession(db, u.id);
    await audit(db, { projectId: null, actorUserId: u.id, actorLabel: u.display_name, action: "login", details: { ip } });
    return sessionCookie(NextResponse.json({ ok: true }), s.token, s.expiresAt);
  }
  if (action === "logout") {
    const t = req.cookies.get(SESSION_COOKIE)?.value;
    if (t) await destroySession(db, t);
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE);
    void user;
    return res;
  }
  throw new ApiError(404, "unbekannt");
});

export const GET = api<{ action: string }>(async ({ db, user }, { action }) => {
  if (action !== "me") throw new ApiError(404, "unbekannt");
  if (!user) return { user: null, projects: [] };
  const projects = await db.query<{ id: string; name: string; is_demo: boolean; role: string }>(
    `select p.id, p.name, p.is_demo, m.role from memberships m join projects p on p.id=m.project_id
      where m.user_id=$1 and m.revoked_at is null and (m.expires_at is null or m.expires_at > now()) order by p.is_demo, p.created_at`,
    [user.id],
  );
  return { user, projects };
});
