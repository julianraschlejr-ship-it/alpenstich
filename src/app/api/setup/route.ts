import { NextResponse } from "next/server";
import { z } from "zod";
import { api, body, ApiError, sessionCookie } from "@/lib/server/http";
import { createSession, hashPassword } from "@/lib/server/auth";
import { rateLimit, audit } from "@/lib/server/infra";
import { setupNeeded, setupTokenConfigured, setupTokenMatches } from "@/lib/server/setup";
import { createProject } from "@/lib/demo/seed";

export const runtime = "nodejs";

export const GET = api(async ({ db }) => ({
  needed: await setupNeeded(db),
  tokenConfigured: setupTokenConfigured(),
  // Ohne DATABASE_URL läuft die eingebettete Datenbank: bei Hostern oft nicht dauerhaft gespeichert
  persistentDb: db.kind === "pg",
}));

export const POST = api(async ({ db, req, ip }) => {
  rateLimit(`setup:${ip}`, 5, 5);
  const b = await body(
    req,
    z.object({
      token: z.string().min(1).max(200),
      email: z.string().email().max(200),
      name: z.string().trim().min(1).max(100),
      password: z.string().min(10).max(200),
      projectName: z.string().trim().min(1).max(100),
    }),
  );
  if (!setupTokenConfigured()) throw new ApiError(403, "Einrichtung gesperrt: SETUP_TOKEN ist auf dem Server nicht gesetzt.");
  if (!setupTokenMatches(b.token)) throw new ApiError(403, "Einrichtungs-Code falsch.");
  const email = b.email.trim().toLowerCase();
  const created = await db.tx(async (t) => {
    // Sperre gegen zwei gleichzeitige Einrichtungen
    if (t.kind === "pg") await t.query(`select pg_advisory_xact_lock(472911)`);
    if (!(await setupNeeded(t))) throw new ApiError(409, "Die Einrichtung ist bereits abgeschlossen. Bitte anmelden.");
    let u = await t.one<{ id: string }>(`select id from users where email=$1`, [email]);
    if (u) await t.query(`update users set password_hash=$2, display_name=$3, is_guest=false where id=$1`, [u.id, hashPassword(b.password), b.name]);
    else u = await t.one<{ id: string }>(`insert into users(email, display_name, password_hash) values ($1,$2,$3) returning id`, [email, b.name, hashPassword(b.password)]);
    const projectId = await createProject(t, b.projectName, u!.id);
    return { userId: u!.id, projectId };
  });
  await audit(db, { projectId: created.projectId, actorUserId: created.userId, actorLabel: b.name, action: "setup.completed", details: { ip } });
  const s = await createSession(db, created.userId);
  return sessionCookie(NextResponse.json({ ok: true, projectId: created.projectId }), s.token, s.expiresAt);
});
