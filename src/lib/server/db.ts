import fs from "node:fs";
import path from "node:path";

/**
 * Datenbankzugriff. Zwei Backends mit identischem SQL:
 *  - PostgreSQL (+ PostGIS) über DATABASE_URL  → Produktion
 *  - PGlite (eingebettetes Postgres als WASM)   → lokal/Demo ohne Installation, Tests
 */
export interface Db {
  kind: "pg" | "pglite";
  hasPostgis: boolean;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type Exec = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;

function wrap(kind: Db["kind"], exec: Exec, txImpl: Db["tx"], close: () => Promise<void>): Db {
  const db: Db = {
    kind,
    hasPostgis: false,
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await exec(sql, params);
      return r.rows as T[];
    },
    async one<T>(sql: string, params: unknown[] = []) {
      const r = await exec(sql, params);
      return ((r.rows[0] as T) ?? null) as T | null;
    },
    tx: txImpl,
    close,
  };
  return db;
}

async function createPg(url: string): Promise<Db> {
  const pg = await import("pg");
  const { Pool, types } = pg.default ?? pg;
  types.setTypeParser(20, (v: string) => parseInt(v, 10));
  types.setTypeParser(1700, (v: string) => parseFloat(v));
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: process.env.DATABASE_SSL_INSECURE !== "true" } : undefined,
  });
  const db: Db = wrap(
    "pg",
    (sql, params) => pool.query(sql, params as unknown[]),
    async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const inner = wrap("pg", (s, p) => client.query(s, p as unknown[]), () => Promise.reject(new Error("nested tx")), async () => {});
        inner.hasPostgis = db.hasPostgis;
        const res = await fn(inner);
        await client.query("commit");
        return res;
      } catch (e) {
        await client.query("rollback");
        throw e;
      } finally {
        client.release();
      }
    },
    () => pool.end(),
  );
  return db;
}

async function createPglite(dir: string | null): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const pgl = dir ? new PGlite(dir) : new PGlite();
  await pgl.waitReady;
  const db: Db = wrap(
    "pglite",
    (sql, params) => pgl.query(sql, params as unknown[]) as Promise<{ rows: unknown[] }>,
    (fn) =>
      pgl.transaction(async (tx) => {
        const inner = wrap("pglite", (s, p) => tx.query(s, p as unknown[]) as Promise<{ rows: unknown[] }>, () => Promise.reject(new Error("nested tx")), async () => {});
        return fn(inner);
      }),
    () => pgl.close(),
  );
  (db as unknown as { __exec: (s: string) => Promise<unknown> }).__exec = (s: string) => pgl.exec(s);
  return db;
}

export function migrationsDir() {
  return path.join(process.cwd(), "db", "migrations");
}

export async function migrate(db: Db): Promise<string[]> {
  await db.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await db.query<{ name: string }>(`select name from schema_migrations`)).map((r) => r.name));
  const files = fs
    .readdirSync(migrationsDir())
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir(), f), "utf8");
    if (db.kind === "pglite") {
      await execMulti(db, sql);
    } else {
      await db.query(sql);
    }
    await db.query(`insert into schema_migrations(name) values ($1)`, [f]);
    applied.push(f);
  }
  const pg = await db.one<{ ok: boolean }>(`select exists(select 1 from pg_extension where extname='postgis') as ok`);
  db.hasPostgis = !!pg?.ok;
  return applied;
}

async function execMulti(db: Db, sql: string) {
  // PGlite.query akzeptiert nur ein Statement; exec mehrere. Wir greifen auf exec zu.
  const anyDb = db as unknown as { __exec?: (s: string) => Promise<unknown> };
  if (anyDb.__exec) await anyDb.__exec(sql);
  else throw new Error("exec nicht verfügbar");
}

declare global {
  // eslint-disable-next-line no-var
  var __alpenstichDb: Promise<Db> | undefined;
}

export async function openDb(opts: { url?: string | null; dir?: string | null; memory?: boolean } = {}): Promise<Db> {
  const url = opts.url !== undefined ? opts.url : process.env.DATABASE_URL;
  let db: Db;
  if (url) db = await createPg(url);
  else {
    const dir = opts.memory ? null : (opts.dir ?? process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite"));
    db = await createPglite(dir);
  }
  return db;
}

/** Prozessweite Instanz (Next.js-Server). */
export function getDb(): Promise<Db> {
  if (!globalThis.__alpenstichDb) {
    globalThis.__alpenstichDb = (async () => {
      const db = await openDb();
      await migrate(db);
      return db;
    })();
    globalThis.__alpenstichDb.catch(() => (globalThis.__alpenstichDb = undefined));
  }
  return globalThis.__alpenstichDb;
}
