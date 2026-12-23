"use client";
import Link from "next/link";
import { Logo } from "@/components/Shell";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client/api";

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((c) => setDemo(!!c.demoEnabled)).catch(() => {});
    fetch("/api/setup").then((r) => r.json()).then((s) => setSetup(!!s.needed)).catch(() => {});
  }, []);
  const demoLogin = async (role: string, target: string) => {
    setBusy(true);
    try {
      const r = await api<{ projectId: string }>("/api/demo/login", { body: { role } });
      router.push(`/p/${r.projectId}${target}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <div className="auth-bg">
    <div className="login">
      <div className="auth-hero">
        <Logo />
        <h1>ALPENSTICH</h1>
        <div className="route-line">Martina → Genève · Race Control</div>
        <p>Fahrer, Begleitauto und Stopps live auf einer Karte. Zugang nur für eingeladene Personen.</p>
      </div>
      <form
        className="card col"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            await api("/api/auth/login", { body: { email, password: pw } });
            router.push("/");
          } catch (e) {
            setErr(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>E-Mail</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Passwort</span>
          <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        </label>
        {err && <div className="alert critical small">{err}</div>}
        <button className="btn primary" disabled={busy}>
          Anmelden
        </button>
      </form>
      {setup && (
        <div className="card col">
          <b>Noch kein Projekt eingerichtet</b>
          <div className="small muted">Beim ersten Start legst du hier dein Projekt und deinen Admin-Zugang an.</div>
          <Link className="btn" href="/setup">
            Zur Ersteinrichtung
          </Link>
        </div>
      )}
      {demo && (
        <div className="card col">
          <div className="spread">
            <b>Demo ausprobieren</b>
            <span className="badge demo">DEMO</span>
          </div>
          <div className="small muted">Fiktive Route, fiktive Pins, simulierte Positionen. Kein Zugang zu echten Daten.</div>
          <div className="grid2">
            <button className="btn" disabled={busy} onClick={() => demoLogin("navigator", "")} data-testid="demo-navigator">
              Crew-Navigator
            </button>
            <button className="btn" disabled={busy} onClick={() => demoLogin("admin", "/roadbook")} data-testid="demo-admin">
              Admin (Roadbook)
            </button>
            <button className="btn" disabled={busy} onClick={() => demoLogin("rider", "/fahrer")} data-testid="demo-rider">
              Radfahrer
            </button>
            <button className="btn" disabled={busy} onClick={() => demoLogin("crew_driver", "/fahrzeug")} data-testid="demo-driver">
              Crew-Fahrer
            </button>
          </div>
          <button className="btn" disabled={busy} onClick={() => demoLogin("guest", "/gast")} data-testid="demo-guest">
            Zuschauer (ohne Konto, nur ansehen)
          </button>
        </div>
      )}
    </div>
    </div>
  );
}
