import { NextResponse } from "next/server";
import { z } from "zod";
import { api, body, ApiError, type Ctx } from "@/lib/server/http";
import { authorize } from "@/lib/server/auth";
import { audit, publish, rateLimit, bus, type BusEvent } from "@/lib/server/infra";
import { buildSnapshot } from "@/lib/server/state";
import { getProject, listDevices, listRouteVersions, projectClock } from "@/lib/server/repo";
import { ingestFix } from "@/lib/server/ingest";
import * as svc from "@/lib/server/services";
import { ensureSimTimer, tickSim } from "@/lib/demo/sim";
import { canReportForDevice, type Role } from "@/lib/core/permissions";
import { GPX_MAX_BYTES } from "@/lib/core/gpx";
import { mergeSettings } from "@/lib/core/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const latlon = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });
const precision = z.enum(["none", "approx", "verified", "demo"]);
const checklist = z.array(z.object({ label: z.string().max(200), done: z.boolean() })).max(50);
const txt = z.string().max(2000).nullable();

const StopPatch = z
  .object({
    code: z.string().min(1).max(12),
    name: z.string().min(1).max(80),
    kind: z.enum(["planned", "optional", "fallback"]),
    plannedKm: z.number().min(0).max(2000),
    rider: latlon.nullable(),
    riderPrecision: precision,
    parking: latlon.nullable(),
    parkingPrecision: precision,
    footpathNote: txt,
    maxStopMin: z.number().int().min(1).max(120),
    materials: checklist,
    tasks: checklist,
    accessNotes: txt,
    parkingRights: txt,
    passNotes: txt,
    closures: txt,
    fallbackStopId: uuid.nullable(),
    plannedRiderEta: z.number().nullable(),
    plannedCrewEta: z.number().nullable(),
    active: z.boolean(),
  })
  .partial()
  .strict();

const actorOf = (c: Ctx, role: Role) => ({ id: c.user!.id, label: `${c.user!.displayName} (${role})` });

async function handle(c: Ctx, pid: string, path: string[]) {
  const { db, req } = c;
  const [a, b, d] = path;
  const M = req.method;
  const auth = (perm: Parameters<typeof authorize>[3]) => authorize(db, c.user, pid, perm);

  /* ---------- Lage ---------- */
  if (a === "state" && M === "GET") {
    const m = await auth("project.read");
    const project = await getProject(db, pid);
    if (project?.isDemo) {
      ensureSimTimer(db, pid);
      await tickSim(db, pid, 400);
    }
    return buildSnapshot(db, pid, { id: c.user!.id, displayName: c.user!.displayName }, m.role);
  }
  if (a === "stream" && M === "GET") {
    await auth("project.read");
    const enc = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream({
      start(ctrl) {
        const send = (s: string) => {
          try {
            ctrl.enqueue(enc.encode(s));
          } catch {
            cleanup();
          }
        };
        const onEv = (ev: BusEvent) => ev.projectId === pid && send(`event: ${ev.type}\ndata: {}\n\n`);
        bus().on("event", onEv);
        const ka = setInterval(() => send(`: keepalive\n\n`), 15000);
        send(`retry: 3000\nevent: hello\ndata: {}\n\n`);
        cleanup = () => {
          clearInterval(ka);
          bus().off("event", onEv);
        };
        req.signal.addEventListener("abort", () => {
          cleanup();
          try {
            ctrl.close();
          } catch {}
        });
      },
      cancel() {
        cleanup();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
  }

  /* ---------- Routen ---------- */
  if (a === "routes" && !b && M === "GET") {
    await auth("sensitive.read");
    return { versions: await listRouteVersions(db, pid) };
  }
  if (a === "routes" && !b && M === "POST") {
    const m = await auth("route.manage");
    rateLimit(`upload:${c.user!.id}`, 10);
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > GPX_MAX_BYTES + 100_000) throw new ApiError(413, "Datei zu gross");
    const form = await req.formData();
    const f = form.get("file");
    if (!(f instanceof File)) throw new ApiError(400, "Keine Datei");
    if (!/\.gpx$/i.test(f.name) && !/gpx|xml/.test(f.type)) throw new ApiError(415, "Nur GPX-Dateien (.gpx) werden akzeptiert");
    if (f.size === 0) throw new ApiError(422, "Die Datei ist leer.");
    if (f.size > GPX_MAX_BYTES) throw new ApiError(413, "Datei zu gross");
    const bytes = Buffer.from(await f.arrayBuffer());
    return svc.importRoute(db, pid, actorOf(c, m.role), { name: f.name, bytes }, { activate: form.get("activate") === "true" });
  }
  if (a === "routes" && b && d === "activate" && M === "POST") {
    const m = await auth("route.manage");
    return svc.activateRoute(db, pid, uuid.parse(b), actorOf(c, m.role));
  }
  if (a === "routes" && b && d === "original" && M === "GET") {
    await auth("sensitive.read");
    const r = await db.one<{ original_gpx: string; original_filename: string }>(`select original_gpx, original_filename from route_versions where id=$1 and project_id=$2`, [uuid.parse(b), pid]);
    if (!r) throw new ApiError(404, "nicht gefunden");
    return new Response(r.original_gpx, { headers: { "Content-Type": "application/gpx+xml", "Content-Disposition": `attachment; filename="${r.original_filename.replace(/[^\w.\-]/g, "_")}"` } });
  }

  /* ---------- Stopps ---------- */
  if (a === "stops" && !b && M === "POST") {
    const m = await auth("stops.edit");
    const p = await body(req, z.object({ code: z.string().min(1).max(12), name: z.string().min(1).max(80), plannedKm: z.number().min(0).max(2000), kind: z.enum(["planned", "optional", "fallback"]) }));
    return { stop: await svc.createStop(db, pid, actorOf(c, m.role), p) };
  }
  if (a === "stops" && b) {
    const sid = uuid.parse(b);
    if (!d && M === "PATCH") {
      const m = await auth("stops.edit");
      const p = await body(req, z.object({ version: z.number().int(), patch: StopPatch }));
      return svc.updateStop(db, pid, sid, p.version, p.patch, actorOf(c, m.role));
    }
    if (!d && M === "DELETE") {
      const m = await auth("stops.edit");
      await svc.deleteStop(db, pid, sid, actorOf(c, m.role));
      return { ok: true };
    }
    if (d === "status" && M === "POST") {
      const p = await body(req, z.object({ to: z.enum(["draft", "review", "confirmed", "skipped", "done"]), note: z.string().max(500).optional() }));
      const m = await auth(["skipped", "done"].includes(p.to) ? "stops.operate" : "stops.edit");
      return svc.setStopStatus(db, pid, sid, p.to, actorOf(c, m.role), p.note);
    }
    if (d === "event" && M === "POST") {
      const m = await auth("stops.operate");
      const p = await body(req, z.object({ ev: z.enum(["rider_arrived", "rider_departed", "crew_arrived", "reset_times"]) }));
      await svc.stopEvent(db, pid, sid, p.ev, actorOf(c, m.role));
      return { ok: true };
    }
    if (d === "reorder" && M === "POST") {
      const m = await auth("stops.edit");
      const p = await body(req, z.object({ dir: z.union([z.literal(-1), z.literal(1)]) }));
      await svc.reorderStop(db, pid, sid, p.dir, actorOf(c, m.role));
      return { ok: true };
    }
    if (d === "eta" && M === "POST") {
      const m = await auth("eta.override");
      const p = await body(req, z.object({ at: z.number().nullable() }));
      await svc.setEtaOverride(db, pid, sid, p.at, actorOf(c, m.role));
      return { ok: true };
    }
    if (d === "handover" && M === "POST") {
      const m = await auth("material.confirm");
      const p = await body(
        req,
        z.object({ items: z.array(z.object({ label: z.string().max(120), qty: z.number().int().min(0).max(99), carbsG: z.number().min(0), sodiumMg: z.number().min(0), fluidMl: z.number().min(0), productId: uuid.nullable() })).max(30) }),
      );
      await svc.prepareHandover(db, pid, sid, p.items, actorOf(c, m.role));
      return { ok: true };
    }
  }
  if (a === "handovers" && b && M === "POST") {
    const m = await auth("material.confirm");
    const p = await body(req, z.object({ actualQty: z.number().int().min(0).max(99) }));
    await svc.confirmHandover(db, pid, uuid.parse(b), p.actualQty, actorOf(c, m.role));
    return { ok: true };
  }

  /* ---------- Nachrichten ---------- */
  if (a === "messages" && !b && M === "POST") {
    const m = await auth("messages.send");
    rateLimit(`msg:${c.user!.id}`, 60);
    const p = await body(
      req,
      z.object({ id: uuid, code: z.enum(["ETA20", "FOOD", "MECH", "COLD", "HOT", "STOP", "MISSED", "SOS", "TEXT", "OK"]), body: z.string().max(500).nullable().optional(), stopId: uuid.nullable().optional(), createdAt: z.number() }),
    );
    return svc.postMessage(db, pid, p, actorOf(c, m.role), m.role);
  }
  if (a === "messages" && !b && M === "DELETE") {
    // Alle Nachrichten des Projekts löschen (nur Admin; wird im Audit-Log festgehalten)
    const m = await auth("data.delete");
    return svc.deleteAllMessages(db, pid, actorOf(c, m.role));
  }
  if (a === "messages" && b && d === "ack" && M === "POST") {
    await auth("messages.read");
    await svc.ackMessage(db, pid, uuid.parse(b), c.user!.id);
    return { ok: true };
  }

  /* ---------- Fortschritt / Funk ---------- */
  if (a === "progress" && M === "POST") {
    const m = await auth("progress.override");
    const p = await body(req, z.object({ m: z.number().min(0), note: z.string().max(300).optional() }));
    await svc.overrideProgress(db, pid, p.m, actorOf(c, m.role), p.note);
    return { ok: true };
  }
  if (a === "radio" && M === "POST") {
    const m = await auth("messages.send");
    await audit(db, { projectId: pid, actorUserId: c.user!.id, actorLabel: c.user!.displayName, action: "radio_contact", details: { role: m.role } });
    publish({ projectId: pid, type: "state" });
    return { ok: true };
  }

  /* ---------- Browser-Standortfreigabe (nur bei aktiver Seite zuverlässig) ---------- */
  if (a === "browser-location" && M === "POST") {
    const m = await auth("tracking.self");
    rateLimit(`bl:${c.user!.id}`, 30);
    const p = await body(
      req,
      z.object({ deviceId: uuid, lat: z.number(), lon: z.number(), deviceTime: z.number(), accuracyM: z.number().nullable(), speedMps: z.number().nullable(), headingDeg: z.number().nullable(), altitudeM: z.number().nullable(), batteryPct: z.number().nullable() }),
    );
    const dev = (await listDevices(db, pid)).find((x) => x.id === p.deviceId);
    if (!dev || !canReportForDevice(m.role, c.user!.id, dev)) throw new ApiError(403, "Dieses Gerät ist Ihnen nicht zugewiesen");
    if (!dev.trackingEnabled) throw new ApiError(409, "Tracking für dieses Gerät ist gestoppt");
    const project = (await getProject(db, pid))!;
    if (project.isDemo) throw new ApiError(409, "Im Demo-Projekt werden nur simulierte Positionen verwendet");
    const r = await ingestFix(db, { id: dev.id, projectId: pid, role: dev.role }, p, "browser", (await projectClock(db, project)).now);
    return { accepted: r.verdict.accept, flags: r.verdict.flags };
  }

  /* ---------- Geräte ---------- */
  if (a === "devices" && !b && M === "GET") {
    const m = await auth("tracking.self");
    const all = await listDevices(db, pid);
    const mine = all.filter((x) => x.userId === c.user!.id);
    const canManage = (await authorize(db, c.user, pid, "devices.manage").then(() => true).catch(() => false));
    return { devices: canManage ? all : mine, role: m.role };
  }
  if (a === "devices" && !b && M === "POST") {
    const m = await auth("devices.manage");
    const p = await body(req, z.object({ role: z.enum(["rider", "vehicle"]), label: z.string().min(1).max(60), personName: z.string().max(60).nullable().optional(), source: z.enum(["owntracks", "traccar", "browser"]), userId: uuid.nullable().optional() }));
    return svc.createDevice(db, pid, p, actorOf(c, m.role));
  }
  if (a === "devices" && b === "app" && M === "POST") {
    // Handy in der nativen App als eigenen Tracker registrieren
    const m = await auth("tracking.self");
    rateLimit(`appdev:${c.user!.id}`, 10);
    const p = await body(req, z.object({ role: z.enum(["rider", "vehicle"]).optional(), platform: z.enum(["android", "ios"]) }));
    const role: "rider" | "vehicle" | undefined = m.role === "rider" ? "rider" : m.role === "crew_driver" ? "vehicle" : p.role;
    if (!role) throw new ApiError(400, "Bitte wählen: Fahrer oder Auto");
    if (m.role === "rider" && p.role === "vehicle") throw new ApiError(403, "Als Fahrer nur das Fahrer-Gerät");
    if (m.role === "crew_driver" && p.role === "rider") throw new ApiError(403, "Als Crew-Fahrer nur das Auto-Gerät");
    const project = (await getProject(db, pid))!;
    if (project.isDemo) throw new ApiError(409, "Im Demo-Projekt werden nur simulierte Positionen verwendet");
    const r = await svc.registerAppDevice(db, pid, { id: c.user!.id, label: c.user!.displayName }, role, p.platform, actorOf(c, m.role));
    publish({ projectId: pid, type: "position" });
    return { deviceId: r.id, role, username: r.ingestUsername, token: r.token };
  }
  if (a === "devices" && b && M === "PATCH") {
    const did = uuid.parse(b);
    const p = await body(req, z.object({ trackingEnabled: z.boolean().optional(), revoke: z.boolean().optional(), rotate: z.boolean().optional(), userId: uuid.nullable().optional() }));
    const dev = (await listDevices(db, pid)).find((x) => x.id === did);
    if (!dev) throw new ApiError(404, "Gerät nicht gefunden");
    // Tracking starten/stoppen darf auch die Person, der das Gerät gehört
    const onlyToggle = p.trackingEnabled !== undefined && !p.revoke && !p.rotate && p.userId === undefined;
    const m = onlyToggle && dev.userId === c.user!.id ? await auth("tracking.self") : await auth("devices.manage");
    if (p.rotate) return svc.rotateDeviceToken(db, pid, did, actorOf(c, m.role));
    await svc.setDeviceState(db, pid, did, p, actorOf(c, m.role));
    return { ok: true };
  }

  /* ---------- Mitglieder / Gäste ---------- */
  if (a === "members" && !b && M === "GET") {
    await auth("members.manage");
    return {
      members: await db.query(
        `select u.id, u.email, u.display_name, u.is_guest, m.role, m.phone, m.expires_at, m.revoked_at from memberships m join users u on u.id=m.user_id where m.project_id=$1 order by m.revoked_at nulls first, m.role`,
        [pid],
      ),
      guestLinks: await db.query(`select id, label, expires_at, revoked_at, created_at from guest_links where project_id=$1 order by created_at desc`, [pid]),
    };
  }
  if (a === "members" && !b && M === "POST") {
    const m = await auth("members.manage");
    const p = await body(req, z.object({ email: z.string().email(), displayName: z.string().min(1).max(80), role: z.enum(["admin", "navigator", "crew_driver", "rider"]), password: z.string().min(10).max(200), phone: z.string().max(40).nullable().optional() }));
    return svc.addMember(db, pid, p, actorOf(c, m.role));
  }
  if (a === "members" && b && M === "DELETE") {
    const m = await auth("members.manage");
    if (b === c.user!.id) throw new ApiError(422, "Eigene Mitgliedschaft kann nicht entzogen werden");
    await svc.revokeMember(db, pid, uuid.parse(b), actorOf(c, m.role));
    return { ok: true };
  }
  if (a === "guest-links" && !b && M === "POST") {
    const m = await auth("members.manage");
    const p = await body(req, z.object({ label: z.string().min(1).max(60), hours: z.number().min(1).max(72) }));
    return svc.createGuestLink(db, pid, p, actorOf(c, m.role));
  }
  if (a === "guest-links" && b && M === "DELETE") {
    const m = await auth("members.manage");
    await db.query(`update guest_links set revoked_at=now() where id=$1 and project_id=$2`, [uuid.parse(b), pid]);
    // bereits eingelöste Gast-Zugänge dieses Links ebenfalls beenden
    await db.query(`update memberships set revoked_at=now() where guest_link_id=$1 and project_id=$2 and revoked_at is null`, [uuid.parse(b), pid]);
    // Gast-Zugänge ohne Link-Bezug (vor Migration 0003) vorsichtshalber ebenfalls beenden
    await db.query(`update memberships set revoked_at=now() where project_id=$1 and role='guest' and guest_link_id is null and revoked_at is null`, [pid]);
    await audit(db, { projectId: pid, actorUserId: c.user!.id, actorLabel: `${c.user!.displayName} (${m.role})`, action: "guest_link_revoke", entityId: b });
    return { ok: true };
  }

  /* ---------- Einstellungen / Verpflegung ---------- */
  if (a === "settings" && M === "PATCH") {
    const m = await auth("route.manage");
    const p = await body(req, z.object({ settings: z.record(z.string(), z.unknown()), name: z.string().min(1).max(80).optional(), targetDurationS: z.number().int().min(3600).max(200000).optional(), plannedStartAt: z.number().nullable().optional() }));
    const project = (await getProject(db, pid))!;
    const merged = mergeSettings({ ...project.settings, ...p.settings });
    await db.query(`update projects set settings=$2::jsonb, name=coalesce($3,name), target_duration_s=coalesce($4,target_duration_s), planned_start_at=case when $5 then $6::timestamptz else planned_start_at end where id=$1`, [
      pid,
      JSON.stringify(merged),
      p.name ?? null,
      p.targetDurationS ?? null,
      p.plannedStartAt !== undefined,
      p.plannedStartAt ? new Date(p.plannedStartAt) : null,
    ]);
    await audit(db, { projectId: pid, actorUserId: c.user!.id, actorLabel: `${c.user!.displayName} (${m.role})`, action: "settings_update", details: p });
    publish({ projectId: pid, type: "state" });
    return { ok: true };
  }
  if (a === "fuel" && M === "PATCH") {
    const m = await auth("stops.edit");
    const p = await body(
      req,
      z.object({
        products: z.array(z.object({ id: uuid.optional(), name: z.string().min(1).max(80), kind: z.enum(["gel", "chew", "drink_mix", "electrolyte", "water", "food", "other"]), carbsG: z.number().min(0).max(500), sodiumMg: z.number().min(0).max(5000), fluidMl: z.number().min(0).max(3000), unit: z.string().max(20), delete: z.boolean().optional() })).optional(),
        inventory: z.array(z.object({ productId: uuid, initialQty: z.number().int().min(0).max(999) })).optional(),
        plan: z.object({ stopId: uuid.nullable(), targets: z.record(z.string(), z.number()), notes: z.string().max(500).nullable().optional() }).optional(),
      }),
    );
    for (const pr of p.products ?? []) {
      if (pr.id && pr.delete) await db.query(`delete from fuel_products where id=$1 and project_id=$2`, [pr.id, pid]);
      else if (pr.id) await db.query(`update fuel_products set name=$3, kind=$4, carbs_g=$5, sodium_mg=$6, fluid_ml=$7, unit=$8 where id=$1 and project_id=$2`, [pr.id, pid, pr.name, pr.kind, pr.carbsG, pr.sodiumMg, pr.fluidMl, pr.unit]);
      else await db.query(`insert into fuel_products(project_id, name, kind, carbs_g, sodium_mg, fluid_ml, unit, sort_order) values ($1,$2,$3,$4,$5,$6,$7,99)`, [pid, pr.name, pr.kind, pr.carbsG, pr.sodiumMg, pr.fluidMl, pr.unit]);
    }
    for (const i of p.inventory ?? [])
      await db.query(`insert into inventory(project_id, product_id, initial_qty) values ($1,$2,$3) on conflict (project_id, product_id) do update set initial_qty=excluded.initial_qty`, [pid, i.productId, i.initialQty]);
    if (p.plan) {
      if (p.plan.stopId) await db.query(`insert into fuel_plans(project_id, stop_id, targets, notes) values ($1,$2,$3::jsonb,$4) on conflict (project_id, stop_id) do update set targets=excluded.targets, notes=excluded.notes, updated_at=now()`, [pid, p.plan.stopId, JSON.stringify(p.plan.targets), p.plan.notes ?? null]);
      else {
        const project = (await getProject(db, pid))!;
        await db.query(`update projects set settings=$2::jsonb where id=$1`, [pid, JSON.stringify(mergeSettings({ ...project.settings, fuel: { ...project.settings.fuel, ...p.plan.targets } }))]);
      }
    }
    await audit(db, { projectId: pid, actorUserId: c.user!.id, actorLabel: `${c.user!.displayName} (${m.role})`, action: "fuel_update", details: p });
    publish({ projectId: pid, type: "state" });
    return { ok: true };
  }
  if (a === "audit" && M === "GET") {
    await auth("sensitive.read");
    return { events: await db.query(`select at, actor_label, action, entity, entity_id, details from audit_events where project_id=$1 order by at desc limit 500`, [pid]) };
  }

  /* ---------- Datenschutz: Export / Löschung ---------- */
  if (a === "export" && M === "GET") {
    const m = await auth("data.export");
    await audit(db, { projectId: pid, actorUserId: c.user!.id, actorLabel: `${c.user!.displayName} (${m.role})`, action: "export" });
    const data = await svc.exportProject(db, pid);
    return new NextResponse(JSON.stringify(data, null, 1), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="alpenstich-export-${pid.slice(0, 8)}.json"` } });
  }
  if (a === "history" && M === "DELETE") {
    const m = await auth("data.delete");
    return svc.deleteLocationHistory(db, pid, actorOf(c, m.role));
  }
  if (a === "project" && M === "DELETE") {
    await auth("data.delete");
    const p = await body(req, z.object({ confirm: z.string() }));
    const project = (await getProject(db, pid))!;
    if (p.confirm !== project.name) throw new ApiError(422, "Zur Bestätigung den Projektnamen exakt eingeben");
    await svc.deleteProject(db, pid);
    return { ok: true };
  }
  throw new ApiError(404, "Unbekannter Endpunkt");
}

const handler = api<{ pid: string; path: string[] }>((c, p) => handle(c, p.pid, p.path));
export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
