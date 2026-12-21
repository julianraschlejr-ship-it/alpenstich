/**
 * Echtes Projekt + Admin-Zugang anlegen (ohne Demo-Daten):
 *   npm run create-admin -- --email you@example.ch --name "Vorname Name" [--project "Alpenstich 2027"]
 * Das Passwort wird interaktiv abgefragt (oder via ADMIN_PASSWORD), nie als Argument.
 * Die Stopp-Kandidaten an der Route (S01–S09, Fallbacks) werden OHNE Pins als „Entwurf“ angelegt.
 */
import readline from "node:readline";
import { migrate, openDb } from "../src/lib/server/db";
import { hashPassword } from "../src/lib/server/auth";
import { createProject } from "../src/lib/demo/seed";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function askHidden(q: string): Promise<string> {
  // Eingabe nicht anzeigen (TTY im Raw-Modus)
  process.stdout.write(q);
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const rl = readline.createInterface({ input: stdin });
    const line = await new Promise<string>((res) => rl.once("line", res));
    rl.close();
    return line;
  }
  stdin.setRawMode(true);
  stdin.resume();
  let buf = "";
  return new Promise((res) => {
    const onData = (d: Buffer) => {
      const s = d.toString("utf8");
      for (const ch of s) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return res(buf);
        }
        if (ch === "\u0003") process.exit(130);
        if (ch === "\u007f") buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const email = arg("email")?.trim().toLowerCase();
  const name = arg("name")?.trim();
  const projectName = arg("project")?.trim() ?? "Projekt Alpenstich";
  if (!email || !name) {
    console.error('Aufruf: npm run create-admin -- --email you@example.ch --name "Vorname Name" [--project "Name"]');
    process.exit(2);
  }
  const pw = process.env.ADMIN_PASSWORD ?? (await askHidden("Passwort (min. 10 Zeichen): "));
  if (pw.length < 10) {
    console.error("Passwort zu kurz (min. 10 Zeichen).");
    process.exit(2);
  }
  const db = await openDb();
  await migrate(db);
  let u = await db.one<{ id: string }>(`select id from users where email=$1`, [email]);
  if (u) await db.query(`update users set password_hash=$2, display_name=$3 where id=$1`, [u.id, hashPassword(pw), name]);
  else u = await db.one<{ id: string }>(`insert into users(email, display_name, password_hash) values ($1,$2,$3) returning id`, [email, name, hashPassword(pw)]);
  const pid = await createProject(db, projectName, u!.id);
  console.log(`Admin ${email} angelegt/aktualisiert. Projekt „${projectName}“: ${pid}`);
  console.log("Nächste Schritte: anmelden → Roadbook → Fahrer-GPX importieren → Stopps mit Pins bestätigen → Verwaltung → Tracker anlegen.");
  await db.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
