import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";
import { getDb, type Db } from "./db";
import { AuthError, SESSION_COOKIE, userFromToken, type SessionUser } from "./auth";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data?: unknown,
  ) {
    super(message);
  }
}

export interface Ctx {
  db: Db;
  user: SessionUser | null;
  req: NextRequest;
  ip: string;
}

export function clientIp(req: NextRequest) {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

/**
 * Wrapper für API-Routen: lädt DB + Benutzer, CSRF-Schutz für verändernde Anfragen
 * (nur JSON mit eigenem Header von derselben Origin), einheitliche Fehler.
 */
export function api<P = Record<string, string>>(
  fn: (ctx: Ctx, params: P) => Promise<unknown>,
  opts: { csrf?: boolean } = {},
) {
  return async (req: NextRequest, context: { params: Promise<P> }) => {
    try {
      const params = (await context.params) as P;
      const mutating = !["GET", "HEAD", "OPTIONS"].includes(req.method);
      if (mutating && opts.csrf !== false) {
        if (req.headers.get("x-alpenstich") !== "1") throw new ApiError(403, "Ungültige Anfrage (CSRF-Schutz)");
        const origin = req.headers.get("origin");
        const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
        if (origin && host && new URL(origin).host !== host) throw new ApiError(403, "Fremde Origin");
      }
      const db = await getDb();
      const user = await userFromToken(db, req.cookies.get(SESSION_COOKIE)?.value);
      const res = await fn({ db, user, req, ip: clientIp(req) }, params);
      if (res instanceof Response) return res;
      return NextResponse.json(res ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      const res = errorResponse(e);
      // Abgelehnte Anfragen protokollieren (nur Methode, Pfad, Status, Meldung – keine Inhalte)
      if (res.status >= 400 && res.status < 500 && res.status !== 401)
        console.warn(`[api] ${req.method} ${req.nextUrl.pathname} → ${res.status}: ${e instanceof Error ? e.message.slice(0, 200) : ""}`);
      return res;
    }
  };
}

export function errorResponse(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof ApiError) return NextResponse.json({ error: e.message, data: e.data }, { status: e.status });
  if (e instanceof ZodError)
    return NextResponse.json({ error: "Ungültige Eingabe", issues: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  console.error(e);
  return NextResponse.json({ error: "Interner Fehler" }, { status: 500 });
}

export async function body<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, "Ungültiges JSON");
  }
  return schema.parse(raw);
}

export function sessionCookie(res: NextResponse, token: string, expiresAt: Date) {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "true",
    path: "/",
    expires: expiresAt,
  });
  return res;
}

