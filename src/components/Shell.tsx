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

/** Bergmarke (dieselbe wie das App-Symbol). */
export function Logo({ className = "logo" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 512 512" aria-hidden>
      <rect width="512" height="512" rx="110" fill="#0b0f14" />
      <path d="M96 360 L206 186 L258 262 L320 150 L420 360 Z" fill="none" stroke="#ff5c8a" strokeWidth="32" strokeLinejoin="round" />
      <path d="M96 404 H420" stroke="#4dabf7" strokeWidth="24" strokeDasharray="42 22" strokeLinecap="round" />
    </svg>
  );
}

type NavItem = { href: string; label: string; short: string; icon: ReactNode; show: boolean };
const I = (d: string) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);
export function navItems(snap: Snapshot): NavItem[] {
  const pid = snap.project.id;
  const perms = new Set(snap.me.permissions);
  return [
    { href: `/p/${pid}`, label: "Command Center", short: "Lage", icon: I("M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14"), show: perms.has("stops.operate") || perms.has("route.manage") },
    { href: `/p/${pid}/fahrer`, label: "Fahrer", short: "Fahrer", icon: I("M5 18a3 3 0 1 0 0-.01M19 18a3 3 0 1 0 0-.01M5 18l4-8h6l4 8M9 10l3 8M13 6h3l-1 4"), show: snap.me.role !== "guest" },
    { href: `/p/${pid}/fahrzeug`, label: "Fahrzeug", short: "Auto", icon: I("M3 16v-4l2-5h14l2 5v4zM3 16v2h3v-2M18 16v2h3v-2M7 13h.01M17 13h.01"), show: snap.me.role !== "guest" },
    { href: `/p/${pid}/roadbook`, label: "Roadbook", short: "Roadbook", icon: I("M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h7M8 11h7"), show: perms.has("sensitive.read") },
    { href: `/p/${pid}/notfall`, label: "Notfall", short: "Notfall", icon: I("M12 3v18M3 12h18"), show: perms.has("sensitive.read") },
    { href: `/p/${pid}/verwaltung`, label: "Verwaltung", short: "Admin", icon: I("M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .2-1.5-1.5.2-2-3-1-1 2h-1.4l-1-2-3 1 .2 2L6.3 7.3 4.3 7.1l-1 3 2 1v1.6l-2 1 1 3 2-.2 1.5 1.5-.2 2 3 1 1-2h1.4l1 2 3-1-.2-2 1.5-1.5 2 .2 1-3-2-1z"), show: perms.has("devices.manage") || perms.has("data.export") },
  ].filter((x) => x.show);
}

/** Navigation unten (Handy/Tablet hochkant): grosse Tippflächen, mit Daumen erreichbar. */
export function BottomNav({ snap }: { snap: Snapshot }) {
  const path = usePathname();
  return (
    <nav className="bottomnav" aria-label="Ansichten">
      {navItems(snap).map((n) => (
        <Link key={n.href} href={n.href} className={`${path === n.href ? "on" : ""} ${n.short === "Notfall" ? "crit" : ""}`} aria-current={path === n.href ? "page" : undefined}>
          {n.icon}
          <span>{n.short}</span>
        </Link>
      ))}
    </nav>
  );
}

export function TopBar({ snap, now, state, children }: { snap: Snapshot | null; now: number; state: SnapshotState; children?: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [theme, toggle] = useTheme();
  const outbox = useOutbox();
  const [showSync, setShowSync] = useState(false);
  const [menu, setMenu] = useState(false);
  if (!snap) return null;
  const pid = snap.project.id;
  const logout = async () => {
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    router.push("/login");
  };
  const pending = outbox.filter((o) => o.projectId === pid);
  return (
    <>
      {snap.project.isDemo && (
        <div className="demo-banner">
          <span className="hide-phone">{snap.route && !snap.route.isDemo ? "DEMO-MODUS · ECHTE FAHRER-GPX · STOPPS, PINS, POSITIONEN UND AUTOSTRECKE FIKTIV · NICHT FÜR DEN REALEN EINSATZ" : "DEMO-MODUS · FIKTIVE ROUTE, PINS UND POSITIONEN · NICHT FÜR DEN REALEN EINSATZ"}</span>
          <span className="phone-only">DEMO · FIKTIVE DATEN · NICHT FÜR DEN EINSATZ</span>
        </div>
      )}
      {(!state.online || state.fromCache) && (
        <div className="offline-banner" data-testid="offline-banner">
          OFFLINE / KEINE VERBINDUNG – Daten Stand {state.fetchedAt ? formatClock(state.fetchedAt) : "unbekannt"}. Positionen können veraltet sein.
        </div>
      )}
      <header className="topbar">
        <Link href={`/p/${pid}`} className="brand" style={{ textDecoration: "none" }}>
          <Logo />
          <span className="wm">
            ALPENSTICH<small>RACE CONTROL</small>
          </span>
        </Link>
        <nav className="topnav">
          {navItems(snap).map((n) => (
            <Link key={n.href} href={n.href} className={path === n.href ? "on" : ""}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="grow" />
        {children && <div className="topbar-extra">{children}</div>}
        <span className="clock" title="Europe/Zurich" data-testid="clock">
          <span className="day">{formatDay(now)} </span>
          {formatClock(now, true)}
          {snap.clock.simulated && <span className="badge demo" style={{ marginLeft: 6 }}>SIM ×{snap.clock.rate}{snap.clock.running ? "" : " ⏸"}</span>}
        </span>
        <button className={`btn sm ${pending.length ? "danger" : ""}`} onClick={() => setShowSync((v) => !v)} title="Synchronisation">
          {pending.length ? `${pending.length} offen` : state.online ? "synchron" : "offline"}
        </button>
        <span className="small muted desk-only">
          {snap.me.displayName} · {ROLE_LABEL[snap.me.role]}
        </span>
        <button className="btn sm ghost hide-phone" onClick={toggle} aria-label="Hell/Dunkel">
          {theme === "dark" ? "☀" : "☾"}
        </button>
        <button className="btn sm ghost desk-only" onClick={() => void logout()}>
          Abmelden
        </button>
        <button className="btn sm mobile-only" onClick={() => setMenu((v) => !v)} aria-label="Menü" aria-expanded={menu}>
          ☰
        </button>
      </header>
      {menu && (
        <div className="sheet-backdrop" onClick={() => setMenu(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="small muted">
              Angemeldet als <b>{snap.me.displayName}</b> · {ROLE_LABEL[snap.me.role]}
            </div>
            <button className="btn" onClick={toggle}>
              {theme === "dark" ? "Hellmodus" : "Dunkelmodus"}
            </button>
            <button className="btn danger" onClick={() => void logout()}>
              Abmelden
            </button>
            <button className="btn ghost" onClick={() => setMenu(false)}>
              Schliessen
            </button>
          </div>
        </div>
      )}
      <BottomNav snap={snap} />
      {showSync && (
        <div className="card sync-pop">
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

/**
 * Hinweise übersichtlich: Kritisches immer sichtbar, sonst nur die ersten `show` Warnungen,
 * der Rest (und reine Info-Hinweise) eingeklappt.
 */
export function Warnings({ items, max = 8, show = 2 }: { items: Warning[]; max?: number; show?: number }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const order = { critical: 0, warn: 1, info: 2 };
  const sorted = [...items].filter((w) => w.key !== "demo").sort((a, b) => order[a.level] - order[b.level]).slice(0, max);
  const crit = sorted.filter((w) => w.level === "critical");
  const rest = sorted.filter((w) => w.level !== "critical");
  const visible = [...crit, ...rest.filter((w) => w.level === "warn").slice(0, Math.max(0, show - crit.length))];
  const hidden = sorted.filter((w) => !visible.includes(w));
  const one = (w: Warning) => (
    <div key={w.key + w.text} className={`alert icon ${w.level}`}>
      <span className="alert-ic" aria-hidden>{w.level === "critical" ? "‼" : w.level === "warn" ? "!" : "i"}</span>
      <span>{w.text}</span>
    </div>
  );
  if (!sorted.length) return null;
  return (
    <div className="col warnings" data-testid="warnings">
      {visible.map(one)}
      {hidden.length > 0 && (
        <>
          {open && hidden.map(one)}
          <button className="btn sm ghost more" onClick={() => setOpen((v) => !v)}>
            {open ? "Weniger Hinweise" : `${hidden.length} weitere Hinweise anzeigen`}
          </button>
        </>
      )}
    </div>
  );
}

/** Lade-/Fehlerzustand inkl. Weiterleitung zum Login. */
export function Gate({ state, children }: { state: SnapshotState; children: ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    if (state.status === 401) router.replace("/login");
  }, [state.status, router]);
  const guestElsewhere = state.snap?.me.role === "guest" && typeof window !== "undefined" && !window.location.pathname.endsWith("/gast");
  useEffect(() => {
    if (guestElsewhere && state.snap) router.replace(`/p/${state.snap.project.id}/gast`);
  }, [guestElsewhere, state.snap, router]);
  if (guestElsewhere) return <div className="login muted">Weiter zur Zuschaueransicht …</div>;
  if (state.snap) return <>{children}</>;
  if (state.status === 403) return <div className="login card">Kein Zugriff auf dieses Projekt.</div>;
  return <div className="login muted">{state.error ?? "Lade Lage …"}</div>;
}
