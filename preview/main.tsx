/**
 * Statische Vorschau: echte App-Ansichten, gespeist aus einer aufgezeichneten Demo-Fahrt.
 * Baut mit preview/build.mjs zu einer Webseite ohne Server.
 */
import "@/app/globals.css";
import "maplibre-gl/dist/maplibre-gl.css";
import { createRoot } from "react-dom/client";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import CommandCenter from "@/app/p/[pid]/page";
import Fahrer from "@/app/p/[pid]/fahrer/page";
import Fahrzeug from "@/app/p/[pid]/fahrzeug/page";
import Roadbook from "@/app/p/[pid]/roadbook/page";
import Notfall from "@/app/p/[pid]/notfall/page";
import { formatClock, formatDay } from "@/lib/core/time";
import { previewMapConfig } from "./basemap";
import { VIEWS, frameCount, frameTime, getState, getVersion, load, setIndex, setPlaying, setSpeed, setView, subscribe, currentSnapshot, type View } from "./shims/player";

(window as unknown as { __ALPENSTICH_PREVIEW: unknown }).__ALPENSTICH_PREVIEW = {
  workerUrl: new URL("maplibre-gl-worker.js", location.href).href,
  // Externe Kartenanbieter sind in der Vorschau nicht erreichbar → eingebettete swisstopo-Kacheln
  // (falls beim Bauen vorhanden), sonst neutraler Hintergrund
  config: previewMapConfig(),
};

const params = Promise.resolve({ pid: "vorschau" });
const PAGES: Record<View, (p: { params: Promise<{ pid: string }> }) => React.ReactNode> = {
  zentrale: CommandCenter,
  fahrer: Fahrer,
  fahrzeug: Fahrzeug,
  roadbook: Roadbook,
  notfall: Notfall,
  verwaltung: () => (
    <div className="login">
      <div className="card col">
        <h3>Verwaltung</h3>
        <p className="small">Geräte, Zugänge, Gast-Links und Datenexport gibt es nur in der echten App mit Server.</p>
        <button className="btn" onClick={() => setView("zentrale")}>
          zurück zum Command Center
        </button>
      </div>
    </div>
  ),
};
const SPEEDS: Array<[number, string]> = [
  [0.5, "×30"],
  [1, "×60"],
  [3, "×180"],
  [10, "×600"],
];

function Bar() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const s = getState();
  const [open, setOpen] = useState(true);
  const n = frameCount();
  const t = frameTime(s.index);
  if (!open)
    return (
      <button className="pv-fab" onClick={() => setOpen(true)} aria-label="Vorschau-Steuerung öffnen">
        ▶ Vorschau
      </button>
    );
  return (
    <div className="pv-bar" role="region" aria-label="Vorschau-Steuerung">
      <div className="pv-row">
        <button className="btn sm primary" onClick={() => setPlaying(!s.playing)} aria-label={s.playing ? "Pause" : "Abspielen"}>
          {s.playing ? "Pause" : "Abspielen"}
        </button>
        <select value={s.speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Geschwindigkeit">
          {SPEEDS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input type="range" min={0} max={Math.max(0, n - 1)} value={s.index} onChange={(e) => setIndex(Number(e.target.value))} aria-label="Zeitpunkt der Fahrt" />
        <span className="pv-time">
          <span className="pv-day">{formatDay(t)} </span>
          {formatClock(t)}
        </span>
        <button className="btn sm ghost" onClick={() => setOpen(false)} aria-label="Leiste einklappen">
          ✕
        </button>
      </div>
      <div className="pv-views">
        {VIEWS.map(([v, l]) => (
          <button key={v} className={`btn sm ${s.view === v ? "primary" : ""}`} onClick={() => setView(v)}>
            {l}
          </button>
        ))}
        <span className="pv-note">Vorschau · echte GPX, Rest fiktiv · Karte © swisstopo</span>
      </div>
    </div>
  );
}

function Toast() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const m = getState().toast;
  return m ? <div className="pv-toast">{m}</div> : null;
}

function App() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const [err, setErr] = useState<string | null>(null);
  const [bytes, setBytes] = useState(0);
  useEffect(() => {
    load(setBytes).catch((e) => setErr(String(e?.message ?? e)));
    const fromHash = () => {
      const h = location.hash.slice(1) as View;
      if ([...VIEWS.map((v) => v[0]), "verwaltung"].includes(h)) setView(h);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  const s = getState();
  if (err) return <div className="pv-load">Fehler: {err}</div>;
  if (!currentSnapshot())
    return (
      <div className="pv-load">
        <div className="brand" style={{ fontSize: 20 }}>
          ALPENSTICH<small>RACE CONTROL</small>
        </div>
        <p>Demo-Fahrt wird geladen … {(bytes / 1e6).toFixed(1)} MB</p>
      </div>
    );
  const Page = PAGES[s.view];
  return (
    <>
      <Suspense fallback={<div className="pv-load">lädt …</div>}>
        <div key={s.view} className="pv-page">
          <Page params={params} />
        </div>
      </Suspense>
      <Bar />
      <Toast />
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
