"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { Snapshot, Warning } from "@/lib/core/snapshot";
import { formatClock, formatDay } from "@/lib/core/time";
import { ROLE_LABEL } from "@/lib/core/permissions";
import { readOutbox, subscribeOutbox, flush, discard, type OutboxItem } from "@/lib/client/outbox";
import { api } from "@/lib/client/api";
import type { SnapshotState } from "@/lib/client/useSnapshot";

export function useTheme(): [string, () => void] {
  const [t, setT] = useState("light");
  useEffect(() => setT(document.documentElement.dataset.theme ?? "light"), []);
  const toggle = () => {
    const n = t === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = n;
    localStorage.setItem("alpenstich.theme", n);
    setT(n);
    window.dispatchEvent(new Event("alpenstich-theme"));
  };
  return [t, toggle];
}

export function useOutbox(): OutboxItem[] {
  const [items, setItems] = useState<OutboxItem[]>([]);
  useEffect(() => {
    setItems(readOutbox());
    return subscribeOutbox(setItems) as () => void;
  }, []);
  return items;
}

export function TopBar({ snap, now, state, children }: { snap: Snapshot | null; now: number; state: SnapshotState; children?: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [theme, toggle] = useTheme();
  const outbox = useOutbox();
  const [showSync, setShowSync] = useState(false);
  if (!snap) return null;
  const pid = snap.project.id;
  const perms = new Set(snap.me.permissions);
  const links: Array<[string, string, boolean]> = [
    [`/p/${pid}`, "Command Center", perms.has("stops.operate") || perms.has("route.manage")],
    [`/p/${pid}/fahrer`, "Fahrer", snap.me.role !== "guest"],
    [`/p/${pid}/fahrzeug`, "Fahrzeug", snap.me.role !== "guest"],
    [`/p/${pid}/roadbook`, "Roadbook", perms.has("sensitive.read")],
    [`/p/${pid}/notfall`, "Notfall", perms.has("sensitive.read")],
    [`/p/${pid}/verwaltung`, "Verwaltung", perms.has("devices.manage") || perms.has("data.export")],
  ];
  const pending = outbox.filter((o) => o.projectId === pid);
  return (
    <>
      {snap.project.isDemo && <div className="demo-banner">{snap.route && !snap.route.isDemo ? "DEMO-MODUS · ECHTE FAHRER-GPX · STOPPS, PINS, POSITIONEN UND AUTOSTRECKE FIKTIV · NICHT FÜR DEN REALEN EINSATZ" : "DEMO-MODUS · FIKTIVE ROUTE, PINS UND POSITIONEN · NICHT FÜR DEN REALEN EINSATZ"}</div>}
      {(!state.online || state.fromCache) && (
        <div className="offline-banner" data-testid="offline-banner">
          OFFLINE / KEINE VERBINDUNG – Daten Stand {state.fetchedAt ? formatClock(state.fetchedAt) : "unbekannt"}. Positionen können veraltet sein.
        </div>
      )}
      <header className="topbar">
        <div className="brand">
          ALPENSTICH<small>RACE CONTROL</small>
        </div>
        <nav>
          {links
            .filter((l) => l[2])
            .map(([href, label]) => (
              <Link key={href} href={href} className={path === href ? "on" : ""}>
                {label}
              </Link>
            ))}
        </nav>
        <div className="grow" />
        {children}
        <span className="clock" title="Europe/Zurich" data-testid="clock">
          {formatDay(now)} {formatClock(now, true)}
          {snap.clock.simulated && <span className="badge demo" style={{ marginLeft: 6 }}>SIM ×{snap.clock.rate}{snap.clock.running ? "" : " ⏸"}</span>}
        </span>
        <button className={`btn sm ${pending.length ? "danger" : ""}`} onClick={() => setShowSync((v) => !v)} title="Synchronisation">
          {pending.length ? `${pending.length} nicht zugestellt` : state.online ? "synchron" : "offline"}
        </button>
        <span className="small muted">
          {snap.me.displayName} · {ROLE_LABEL[snap.me.role]}
        </span>
        <button className="btn sm ghost" onClick={toggle} aria-label="Hell/Dunkel">
          {theme === "dark" ? "☀" : "☾"}
        </button>
        <button
          className="btn sm ghost"
          onClick={async () => {
            await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
            router.push("/login");
          }}
        >
          Abmelden
        </button>
      </header>
      {showSync && (
        <div className="card" style={{ position: "absolute", right: 12, top: 56, zIndex: 50, width: 380 }}>
          <h3>Synchronisation</h3>
          {!pending.length && <div className="small muted">Alles zugestellt.</div>}
          {pending.map((o) => (
            <div key={o.id} className="spread small" style={{ padding: "4px 0", borderBottom: "1px solid var(--border)" }}>
              <span>
                <b>{o.label}</b>
                <br />
                <span className={`badge ${o.state === "konflikt" ? "crit" : o.state === "fehler" ? "warn" : "info"}`}>{o.state}</span> {o.error ?? ""}
              </span>
              <button className="btn sm" onClick={() => discard(o.id)}>
                verwerfen
              </button>
            </div>
          ))}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn sm" onClick={() => void flush()}>
              jetzt senden
            </button>
            <button className="btn sm ghost" onClick={() => setShowSync(false)}>
              schliessen
            </button>
          </div>
          <p className="tiny muted">Konflikte werden nie automatisch überschrieben. Aktuellen Stand prüfen und Aktion bewusst neu auslösen.</p>
        </div>
      )}
    </>
  );
}

export function Warnings({ items, max = 8 }: { items: Warning[]; max?: number }) {
  if (!items.length) return null;
  const order = { critical: 0, warn: 1, info: 2 };
  return (
    <div className="col" data-testid="warnings">
      {[...items]
        .sort((a, b) => order[a.level] - order[b.level])
        .slice(0, max)
        .map((w) => (
          <div key={w.key + w.text} className={`alert icon ${w.level}`}>
            <span className="alert-ic" aria-hidden>{w.level === "critical" ? "‼" : w.level === "warn" ? "!" : "i"}</span>
            <span>{w.text}</span>
          </div>
        ))}
    </div>
  );
}

/** Lade-/Fehlerzustand inkl. Weiterleitung zum Login. */
export function Gate({ state, children }: { state: SnapshotState; children: ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    if (state.status === 401) router.replace("/login");
  }, [state.status, router]);
  if (state.snap) return <>{children}</>;
  if (state.status === 403) return <div className="login card">Kein Zugriff auf dieses Projekt.</div>;
  return <div className="login muted">{state.error ?? "Lade Lage …"}</div>;
}
