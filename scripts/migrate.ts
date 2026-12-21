/** Datenbank-Migrationen ausführen: npm run migrate (DATABASE_URL oder PGLITE_DIR). */
import { migrate, openDb } from "../src/lib/server/db";

async function main() {
  const db = await openDb();
  const applied = await migrate(db);
  console.log(`Datenbank: ${db.kind}${db.hasPostgis ? " + PostGIS" : ""}`);
  console.log(applied.length ? `Ausgeführt: ${applied.join(", ")}` : "Keine neuen Migrationen.");
  await db.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
