import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/server/db";
import { createSession } from "@/lib/server/auth";
import { redeemGuestLink } from "@/lib/server/services";
import { sessionCookie, errorResponse, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/infra";

export const runtime = "nodejs";

/** Gast-Link einlösen → zeitlich begrenzte Gast-Sitzung, nur Live-Karte. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  try {
    rateLimit(`guest:${clientIp(req)}`, 10);
    const db = await getDb();
    const g = await redeemGuestLink(db, (await ctx.params).token);
    const hours = Math.max(0.1, (g.expiresAt.getTime() - Date.now()) / 3600000);
    const s = await createSession(db, g.userId, hours / 24);
    return sessionCookie(NextResponse.redirect(new URL(`/p/${g.projectId}/gast`, req.url)), s.token, s.expiresAt);
  } catch (e) {
    return errorResponse(e);
  }
}
