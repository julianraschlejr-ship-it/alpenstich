import { NextResponse } from "next/server";
import { z } from "zod";
import { api, body, ApiError, sessionCookie } from "@/lib/server/http";
import { authorize, createSession } from "@/lib/server/auth";
import { demoEnabled, ensureDemo, resetDemo } from "@/lib/demo/control";
import { DEMO_USERS } from "@/lib/demo/seed";
import { simAction, getSim, ensureSimTimer } from "@/lib/demo/sim";
import { findDemoProject } from "@/lib/demo/seed";
import { rateLimit, audit } from "@/lib/server/infra";

export const runtime = "nodejs";

const Action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("run"), running: z.boolean() }),
  z.object({ kind: z.literal("rate"), rate: z.number().min(1).max(240) }),
  z.object({ kind: z.literal("advance"), minutes: z.number().min(1).max(240) }),
  z.object({ kind: z.literal("rider_gap"), minutes: z.number().min(1).max(60) }),
  z.object({ kind: z.literal("car_gap"), minutes: z.number().min(1).max(60) }),
  z.object({ kind: z.literal("halt"), minutes: z.number().min(1).max(60) }),
  z.object({ kind: z.literal("mechanic"), minutes: z.number().min(1).max(60) }),
  z.object({ kind: z.literal("crew_late"), minutes: z.number().min(1).max(120) }),
  z.object({ kind: z.literal("skip_next") }),
]);

export const POST = api<{ action: string }>(async ({ db, req, ip, user }, { action }) => {
  if (!demoEnabled()) throw new ApiError(404, "Demo-Modus deaktiviert");
  if (action === "login") {
    rateLimit(`demo-login:${ip}`, 20);
    const b = await body(req, z.object({ role: z.enum(["admin", "navigator", "crew_driver", "rider", "guest"]) }));
    const pid = await ensureDemo(db);
    const du = DEMO_USERS.find((u) => u.role === b.role)!;
    let u = await db.one<{ id: string }>(`select id from users where email=$1`, [du.email]);
    // ältere Demo-Datenbanken kennen den Demo-Zuschauer noch nicht
    if (!u) u = await db.one<{ id: string }>(`insert into users(email, display_name) values ($1,$2) returning id`, [du.email, du.name]);
    const has = await db.one(`select 1 from memberships where project_id=$1 and user_id=$2 and revoked_at is null`, [pid, u!.id]);
    if (!has) await db.query(`insert into memberships(project_id, user_id, role, phone) values ($1,$2,$3,$4)`, [pid, u!.id, du.role, du.phone]);
    const s = await createSession(db, u!.id, 2);
    return sessionCookie(NextResponse.json({ ok: true, projectId: pid }), s.token, s.expiresAt);
  }
  const pid = await findDemoProject(db);
  if (!pid) throw new ApiError(404, "Kein Demo-Projekt");
  const m = await authorize(db, user, pid, "demo.control");
  if (action === "reset") {
    const id = await resetDemo(db);
    // Mitgliedschaften wurden neu angelegt; Session bleibt gültig (gleiche Demo-Benutzer)
    await audit(db, { projectId: id, actorUserId: user!.id, actorLabel: user!.displayName, action: "demo_reset" });
    ensureSimTimer(db, id);
    return { ok: true, projectId: id };
  }
  if (action === "action") {
    const a = await body(req, Action);
    const s = await simAction(db, pid, a, { id: user!.id, label: `${user!.displayName} (${m.role})` });
    return { ok: true, clock: s.clock, log: s.log.slice(-8) };
  }
  throw new ApiError(404, "unbekannt");
});

export const GET = api<{ action: string }>(async ({ db, user }, { action }) => {
  if (action !== "status") throw new ApiError(404, "unbekannt");
  const pid = await findDemoProject(db);
  if (!pid || !user) return { enabled: demoEnabled(), projectId: pid };
  await authorize(db, user, pid, "project.read");
  const s = await getSim(db, pid);
  return { enabled: demoEnabled(), projectId: pid, clock: s?.clock, log: s?.log.slice(-12) ?? [], rider: s ? { mode: s.rider.mode, gapUntil: s.rider.gapUntil } : null, car: s ? { mode: s.car.mode, gapUntil: s.car.gapUntil, slowUntil: s.car.slowUntil } : null };
});
