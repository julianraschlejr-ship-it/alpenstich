/** Ersteinrichtung im Browser: nur mit SETUP_TOKEN, nur einmal. */
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { migrate, openDb, type Db } from "@/lib/server/db";
import { GET, POST } from "@/app/api/setup/route";

let db: Db;
const ctx = { params: Promise.resolve({}) };
const post = (b: unknown, ip = "10.0.0.1") =>
  POST(
    new NextRequest("http://localhost/api/setup", {
      method: "POST",
      headers: { "content-type": "application/json", "x-alpenstich": "1", host: "localhost", origin: "http://localhost", "x-forwarded-for": ip },
      body: JSON.stringify(b),
    }),
    ctx,
  );
const state = async () => (await GET(new NextRequest("http://localhost/api/setup"), ctx)).json();
const form = { token: "richtiger-code-123", name: "Test Admin", email: "Admin@Example.ch", password: "langes-passwort", projectName: "Projekt Test" };

beforeAll(async () => {
  db = await openDb({ memory: true });
  await migrate(db);
  globalThis.__alpenstichDb = Promise.resolve(db);
});

describe("Ersteinrichtung", () => {
  it("ist ohne SETUP_TOKEN gesperrt", async () => {
    delete process.env.SETUP_TOKEN;
    expect(await state()).toMatchObject({ needed: true, tokenConfigured: false });
    expect((await post(form)).status).toBe(403);
  });
  it("lehnt einen falschen Code und schwache Passwörter ab", async () => {
    process.env.SETUP_TOKEN = "richtiger-code-123";
    expect((await post({ ...form, token: "falsch" }, "10.0.0.2")).status).toBe(403);
    expect((await post({ ...form, password: "kurz" }, "10.0.0.3")).status).toBe(400);
  });
  it("legt Projekt + Admin an, setzt die Sitzung und sperrt sich danach", async () => {
    const r = await post(form, "10.0.0.4");
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toContain("ar_session=");
    const { projectId } = await r.json();
    const m = await db.one<{ role: string; email: string }>(`select m.role, u.email from memberships m join users u on u.id=m.user_id where m.project_id=$1`, [projectId]);
    expect(m).toMatchObject({ role: "admin", email: "admin@example.ch" });
    const stops = await db.one<{ n: number }>(`select count(*)::int as n from stops where project_id=$1 and rider_lat is null`, [projectId]);
    expect(stops!.n).toBeGreaterThan(0); // Kandidaten ohne Pins
    expect(await state()).toMatchObject({ needed: false });
    expect((await post({ ...form, email: "zweiter@example.ch" }, "10.0.0.5")).status).toBe(409);
  });
});
