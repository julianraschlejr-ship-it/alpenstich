import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/server/db";
import { ingestFix } from "@/lib/server/ingest";
import { rateLimit } from "@/lib/server/infra";
import { deviceByToken, receivedNow } from "@/lib/server/tracker-auth";
import { errorResponse, clientIp } from "@/lib/server/http";

export const runtime = "nodejs";

/**
 * OwnTracks HTTP-Modus (https://owntracks.org/booklet/tech/http/).
 * Authentifizierung: HTTP Basic – Benutzername = Geräte-Benutzer, Passwort = Geräte-Token.
 * Antwort: JSON-Array (leer), wie von OwnTracks erwartet.
 */
export async function POST(req: NextRequest) {
  try {
    rateLimit(`ot-ip:${clientIp(req)}`, 240);
    const authz = req.headers.get("authorization") ?? "";
    if (!authz.startsWith("Basic ")) {
      console.warn("[owntracks] Anfrage ohne Anmeldung (Basic Auth fehlt) – in OwnTracks Benutzer/Passwort eintragen");
      return new NextResponse("Unauthorized", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="alpenstich"' } });
    }
    const [user, ...rest] = Buffer.from(authz.slice(6), "base64").toString("utf8").split(":");
    const db = await getDb();
    const dev = await deviceByToken(db, rest.join(":"), user);
    if (!dev) console.warn(`[owntracks] Anmeldung abgelehnt für Benutzer "${user.slice(0, 40)}" (Benutzer oder Token falsch)`);
    if (!dev) return new NextResponse("Unauthorized", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="alpenstich"' } });
    rateLimit(`ot-dev:${dev.id}`, 120);
    const text = await req.text();
    if (text.length > 20000) return NextResponse.json({ error: "zu gross" }, { status: 413 });
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "Ungültiges JSON" }, { status: 400 });
    }
    console.info(`[owntracks] ${dev.role}-Gerät: Meldung ${String(msg._type)}${dev.trackingEnabled ? "" : " (Tracking gestoppt – verworfen)"}`);
    if (msg._type !== "location") return NextResponse.json([]); // andere Typen (lwt, transition, …) ignorieren
    if (!dev.trackingEnabled) return NextResponse.json([]); // Tracking gestoppt: annehmen, aber verwerfen
    if (dev.isDemo) return NextResponse.json([]);
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const tst = n(msg.tst);
    const vel = n(msg.vel); // km/h
    const res = await ingestFix(
      db,
      dev,
      {
        lat: Number(msg.lat),
        lon: Number(msg.lon),
        deviceTime: tst != null ? tst * 1000 : NaN,
        accuracyM: n(msg.acc),
        speedMps: vel != null && vel >= 0 ? vel / 3.6 : null,
        headingDeg: n(msg.cog),
        altitudeM: n(msg.alt),
        batteryPct: n(msg.batt),
      },
      "owntracks",
      await receivedNow(db, dev.projectId),
    );
    const v = (res as { verdict?: { accept?: boolean; reason?: string } } | undefined)?.verdict;
    if (v && !v.accept) console.warn(`[owntracks] Position nicht übernommen: ${v.reason ?? "unplausibel"}`);
    return NextResponse.json([]);
  } catch (e) {
    return errorResponse(e);
  }
}
