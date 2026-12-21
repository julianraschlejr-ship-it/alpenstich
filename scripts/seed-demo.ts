/** Demo-Projekt (fiktive Daten) neu anlegen: npm run seed:demo. Echte Projekte bleiben unberührt. */
import { migrate, openDb } from "../src/lib/server/db";
import { resetDemo } from "../src/lib/demo/control";

async function main() {
  const db = await openDb();
  await migrate(db);
  const id = await resetDemo(db, { running: false });
  console.log(`Demo-Projekt angelegt: ${id}`);
  console.log("Anmeldung: Startseite → Demo-Rolle wählen (oder admin@demo.alpenstich / demo).");
  await db.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
