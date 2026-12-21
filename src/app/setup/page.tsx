"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client/api";
import { landingFor } from "@/lib/client/nav";

interface SetupState {
  needed: boolean;
  tokenConfigured: boolean;
  persistentDb: boolean;
}

/** Ersteinrichtung: erstes Projekt + Admin-Zugang im Browser anlegen (einmalig, mit Einrichtungs-Code). */
export default function Setup() {
  const router = useRouter();
  const [st, setSt] = useState<SetupState | null>(null);
  const [f, setF] = useState({ token: "", name: "", email: "", password: "", password2: "", projectName: "Projekt Alpenstich" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SetupState>("/api/setup").then(setSt).catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const head = (
    <div>
      <div className="brand" style={{ fontSize: 18 }}>
        ALPENSTICH<small>RACE CONTROL</small>
      </div>
      <h1 style={{ marginBottom: 0 }}>Ersteinrichtung</h1>
    </div>
  );
  if (!st)
    return (
      <div className="login">
        {head}
        {err ? <div className="alert critical small">{err}</div> : <div className="muted">Lade …</div>}
      </div>
    );
  if (!st.needed)
    return (
      <div className="login">
        {head}
        <div className="card col">
          <div>Die Einrichtung ist bereits abgeschlossen.</div>
          <Link className="btn primary" href="/login">
            Zur Anmeldung
          </Link>
        </div>
      </div>
    );
  if (!st.tokenConfigured)
    return (
      <div className="login">
        {head}
        <div className="card col">
          <b>Einrichtung noch gesperrt</b>
          <div className="small">
            Beim Hosting-Anbieter fehlt die Variable <code>SETUP_TOKEN</code>. Dort eine lange, zufällige Zeichenfolge (mindestens 12 Zeichen) eintragen, die App neu
            starten lassen und diese Seite neu laden. Mit genau dieser Zeichenfolge wird hier die Einrichtung freigeschaltet.
          </div>
        </div>
      </div>
    );

  return (
    <div className="login">
      {head}
      <p className="muted small">Legt dein Projekt und deinen Admin-Zugang an. Das geht nur einmal. Danach meldest du dich normal an und lädst die Crew ein.</p>
      {!st.persistentDb && (
        <div className="alert warn small">
          Achtung: Es ist keine Datenbank verbunden (<code>DATABASE_URL</code> fehlt). Daten liegen dann nur im Container und können beim nächsten Neustart verloren gehen.
          Zuerst eine PostgreSQL-Datenbank anlegen und verbinden.
        </div>
      )}
      <form
        className="card col"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          if (f.password !== f.password2) return setErr("Die Passwörter stimmen nicht überein.");
          if (f.password.length < 10) return setErr("Passwort: mindestens 10 Zeichen.");
          setBusy(true);
          try {
            const r = await api<{ projectId: string }>("/api/setup", {
              body: { token: f.token, name: f.name, email: f.email, password: f.password, projectName: f.projectName },
            });
            router.replace(landingFor(r.projectId, "admin"));
          } catch (ex) {
            setErr(ex instanceof Error ? ex.message : String(ex));
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>Einrichtungs-Code (SETUP_TOKEN)</span>
          <input type="password" autoComplete="off" value={f.token} onChange={set("token")} required />
        </label>
        <label className="field">
          <span>Projektname</span>
          <input type="text" value={f.projectName} onChange={set("projectName")} required maxLength={100} />
        </label>
        <label className="field">
          <span>Dein Name</span>
          <input type="text" autoComplete="name" value={f.name} onChange={set("name")} required maxLength={100} />
        </label>
        <label className="field">
          <span>E-Mail (Login)</span>
          <input type="email" autoComplete="username" value={f.email} onChange={set("email")} required />
        </label>
        <label className="field">
          <span>Passwort (mind. 10 Zeichen)</span>
          <input type="password" autoComplete="new-password" value={f.password} onChange={set("password")} required minLength={10} />
        </label>
        <label className="field">
          <span>Passwort wiederholen</span>
          <input type="password" autoComplete="new-password" value={f.password2} onChange={set("password2")} required minLength={10} />
        </label>
        {err && <div className="alert critical small">{err}</div>}
        <button className="btn primary" disabled={busy}>
          Projekt und Admin anlegen
        </button>
      </form>
    </div>
  );
}
