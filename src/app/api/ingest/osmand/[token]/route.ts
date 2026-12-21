import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/server/db";
import { ingestFix } from "@/lib/server/ingest";
import { rateLimit } from "@/lib/server/infra";
import { deviceByToken, receivedNow } from "@/lib/server/tracker-auth";
import { errorResponse, clientIp } from "@/lib/server/http";
import type { RawFix } from "@/lib/core/tracking";

export const runtime = "nodejs";

/**
 * Traccar-Client / OsmAnd-Protokoll. Token im Pfad (HTTPS!).
 * Unterstützt die klassische Query-Variante (speed in Knoten) und die JSON-Variante
 * neuerer Traccar-Client-Versionen (location.coords, speed in m/s, battery.level 0..1).
 */
function parseTime(v: string | null): number {
  if (!v) return NaN;
  if (/^\d+(\.\d+)?$/.test(v)) {
    const x = Number(v);
    return x > 1e12 ? x : x * 1000;
  }
  return Date.parse(v);
}
const num = (v: unknown) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

async function handle(req: NextRequest, token: string) {
  rateLimit(`osm-ip:${clientIp(req)}`, 240);
  const db = await getDb();
  const dev = await deviceByToken(db, token);
  if (!dev) return new NextResponse("Unauthorized", { status: 401 });
  rateLimit(`osm-dev:${dev.id}`, 120);
  const q = req.nextUrl.searchParams;
  let fixes: RawFix[] = [];
  if (q.get("lat") && q.get("lon")) {
    const kn = num(q.get("speed"));
    fixes.push({
      lat: Number(q.get("lat")),
      lon: Number(q.get("lon")),
      deviceTime: parseTime(q.get("timestamp")),
      accuracyM: num(q.get("accuracy")),
      speedMps: kn != null ? kn * 0.514444 : null,
      headingDeg: num(q.get("bearing")),
      altitudeM: num(q.get("altitude")),
      batteryPct: num(q.get("batt")),
    });
  } else if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 200000) return NextResponse.json({ error: "zu gross" }, { status: 413 });
    let j: unknown;
    try {
      j = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "Ungültiges JSON" }, { status: 400 });
    }
    const raw = (j as { location?: unknown }).location ?? j;
    const arr = Array.isArray(raw) ? raw : [raw];
    fixes = arr.slice(0, 500).map((l: Record<string, any>) => ({
      lat: Number(l?.coords?.latitude),
      lon: Number(l?.coords?.longitude),
      deviceTime: parseTime(String(l?.timestamp ?? "")),
      accuracyM: num(l?.coords?.accuracy),
      speedMps: num(l?.coords?.speed) != null && num(l?.coords?.speed)! >= 0 ? num(l?.coords?.speed) : null,
      headingDeg: num(l?.coords?.heading) != null && num(l?.coords?.heading)! >= 0 ? num(l?.coords?.heading) : null,
      altitudeM: num(l?.coords?.altitude),
      batteryPct: num(l?.battery?.level) != null ? Math.round(num(l?.battery?.level)! * 100) : null,
    }));
  }
  if (!fixes.length) return NextResponse.json({ error: "Keine Position" }, { status: 400 });
  if (!dev.trackingEnabled || dev.isDemo) return new NextResponse("OK");
  const now = await receivedNow(db, dev.projectId);
  for (const f of fixes.sort((a, b) => a.deviceTime - b.deviceTime)) await ingestFix(db, dev, f, "traccar", now);
  return new NextResponse("OK");
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  try {
    return await handle(req, (await ctx.params).token);
  } catch (e) {
    return errorResponse(e);
  }
}
export const GET = POST;
