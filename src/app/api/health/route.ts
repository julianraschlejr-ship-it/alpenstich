import { NextResponse } from "next/server";
import { getDb } from "@/lib/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Für den Hosting-Anbieter: läuft die App und erreicht sie die Datenbank? (keine Projektdaten) */
export async function GET() {
  try {
    const db = await getDb();
    await db.query("select 1");
    return NextResponse.json({ ok: true, db: db.kind }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
