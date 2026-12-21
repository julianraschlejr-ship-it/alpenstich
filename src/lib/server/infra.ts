import { EventEmitter } from "node:events";
import type { Db } from "./db";
import { ApiError } from "./http";

/* ---------------- Rate Limiting (Token Bucket, pro Prozess) ---------------- */
const buckets = new Map<string, { tokens: number; at: number }>();
export function rateLimit(key: string, perMinute: number, burst = perMinute) {
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: burst, at: now };
  b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 60000) * perMinute);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    throw new ApiError(429, "Zu viele Anfragen – bitte kurz warten");
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 50000) buckets.clear();
}

/* ---------------- Realtime-Bus ---------------- */
export type BusEvent = { projectId: string; type: "position" | "message" | "stop" | "route" | "clock" | "state" };

declare global {
  // eslint-disable-next-line no-var
  var __alpenstichBus: EventEmitter | undefined;
}
export function bus(): EventEmitter {
  if (!globalThis.__alpenstichBus) {
    globalThis.__alpenstichBus = new EventEmitter();
    globalThis.__alpenstichBus.setMaxListeners(1000);
  }
  return globalThis.__alpenstichBus;
}
export function publish(ev: BusEvent) {
  bus().emit("event", ev);
}

/* ---------------- Audit ---------------- */
export async function audit(
  db: Db,
  a: { projectId: string | null; actorUserId?: string | null; actorLabel?: string | null; action: string; entity?: string; entityId?: string; details?: unknown },
) {
  await db.query(
    `insert into audit_events(project_id, actor_user_id, actor_label, action, entity, entity_id, details, at) values ($1,$2,$3,$4,$5,$6,$7::jsonb, now())`,
    [a.projectId, a.actorUserId ?? null, a.actorLabel ?? null, a.action, a.entity ?? null, a.entityId ?? null, JSON.stringify(a.details ?? {})],
  );
}
