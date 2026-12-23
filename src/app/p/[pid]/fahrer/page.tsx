"use client";
import { use, useState } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { BottomNav, Gate, useOutbox, useTheme } from "@/components/Shell";
import { sendMessage, stopById, EtaText } from "@/components/Panels";
import { BrowserTracking } from "@/components/BrowserTracking";
import type { MessageCode } from "@/lib/core/messages";
import { formatAge, formatClock, formatDuration, km } from "@/lib/core/time";
import { liveStatus } from "@/lib/core/tracking";
import { CREW_STATUS_LABEL } from "@/lib/core/eta";
import Link from "next/link";

/** Fahreransicht: extrem einfach, grosse Tasten. Nur bedienen, wenn es sicher ist (anhalten!). */
export default function RiderView({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const state = useSnapshot(pid);
  const { snap } = state;
  const now = useNow(snap, state.fetchedAt);
  const outbox = useOutbox();
  const [sent, setSent] = useState<Record<string, number>>({});
  const [sosArm, setSosArm] = useState(false);
  const [theme, toggle] = useTheme();
  if (!snap) return <Gate state={state}>{null}</Gate>;
  const next = snap.next;
  const stop = stopById(snap, next?.stopId);
  const car = snap.devices.find((d) => d.role === "vehicle");
  const carSt = liveStatus(car?.position?.deviceTime, now, snap.project.settings.thresholds, car?.trackingEnabled ?? false);
  const a = next?.car.assessment;
  const send = (code: MessageCode, body: string | null = null) => {
    sendMessage(snap, code, body, next?.stopId ?? null);
    setSent((s) => ({ ...s, [code]: Date.now() }));
    setTimeout(state.reload, 800);
  };
  const pending = new Map(outbox.filter((o) => o.projectId === pid).map((o) => [(o.body as { code?: string })?.code, o]));
  const btn = (code: MessageCode, label: string, sub: string, cls = "") => {
    const p = pending.get(code);
    return (
      <button className={`rbtn ${cls} ${p ? "pending" : sent[code] ? "sent" : ""}`} onClick={() => send(code)} data-testid={`rider-${code}`}>
        {label}
        <small>
          {p
            ? p.state === "wartend"
              ? "nicht zugestellt – wird gesendet"
              : `NICHT zugestellt: ${p.error ?? "Fehler"} – Funk/Telefon nutzen`
            : sent[code]
              ? `gesendet ${formatClock(sent[code])}`
              : sub}
        </small>
      </button>
    );
  };
  const fuel = snap.fuel?.current;
  return (
    <div className="rider-view" data-testid="rider-view">
      <BottomNav snap={snap} />
      {snap.project.isDemo && <div className="demo-banner" style={{ borderRadius: 6 }}>DEMO · FIKTIVE DATEN</div>}
      {(!state.online || state.fromCache) && <div className="offline-banner">OFFLINE – Stand {state.fetchedAt ? formatClock(state.fetchedAt) : "?"}</div>}
      <div className="spread small muted">
        <span>{formatClock(now)} · {snap.me.displayName}</span>
        <span className="row">
          <button className="btn sm ghost" onClick={toggle}>{theme === "dark" ? "☀" : "☾"}</button>
          {snap.me.role !== "rider" && <Link className="desk-only" href={`/p/${pid}`}>Crew-Ansicht</Link>}
        </span>
      </div>
      <div className="hero">
        <div className="label">Nächster Treffpunkt</div>
        {stop ? (
          <>
            <div className="code">{stop.code}</div>
            <div className="name">{stop.name}</div>
            <div className="stats">
              <div>
                <div className="label">entlang Route</div>
                <div className="v" data-testid="rider-next-dist">{km(next!.riderDistM)}</div>
              </div>
              <div>
                <div className="label">Ankunft ca.</div>
                <div className="v">{next!.riderEta ? formatClock(next!.riderEta.mid) : "–"}</div>
              </div>
            </div>
            <div className="small muted" style={{ marginTop: 4 }}>
              <EtaText eta={next!.riderEta} now={now} manual={stop.riderEtaManual} />
            </div>
          </>
        ) : (
          <div className="name">Kein bestätigter Treffpunkt</div>
        )}
      </div>
      <div className="hero">
        <div className="spread">
          <div>
            <div className="label">Crew</div>
            <div style={{ fontSize: 20, fontWeight: 800 }}>
              {next?.car.arrivedAt ? "am Treffpunkt ✓" : a ? CREW_STATUS_LABEL[a.status] : "–"}
            </div>
          </div>
          <span className={`badge ${carSt}`}>Auto {carSt}</span>
        </div>
        {car?.position && <div className="small muted">Auto-Position {formatAge(car.position.deviceTime, now)}</div>}
      </div>
      {fuel && (
        <div className="hero">
          <div className="label">Verpflegung bis {stop?.code}</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>
            Bedarf ≈ {Math.round(fuel.need.carbsG)} g KH · {(fuel.need.fluidMlMin / 1000).toFixed(1)}–{(fuel.need.fluidMlMax / 1000).toFixed(1)} l
          </div>
          <div className="small muted">
            dabei laut Übergabe: {Math.round(fuel.handed.carbsG)} g · {(fuel.handed.fluidMl / 1000).toFixed(1)} l · Abschnitt {formatDuration(fuel.need.durationS)}
          </div>
          {!fuel.rangeOk && <div className="alert warn">Reicht evtl. nicht – Crew informieren.</div>}
        </div>
      )}
      <div className="alert warn small">Nur tippen, wenn es sicher ist – am besten angehalten. Funk hat Vorrang.</div>
      <div className="btns">
        {btn("ETA20", `ETA 20 ${stop?.code ?? ""}`, "in ~20 min am Stopp")}
        {btn("FOOD", "Normaler Stopp", "Wasser + Food")}
        {btn("MECH", "Mechanik", "Defekt, Werkzeug")}
        {btn("STOP", "Ich halte an", "sicher angehalten", "stop")}
        {btn("COLD", "Kalt", "warme Kleidung")}
        {btn("HOT", "Heiss", "Schatten/Kühlung")}
        <button
          className="rbtn sos"
          data-testid="rider-SOS"
          onClick={() => {
            if (!sosArm) {
              setSosArm(true);
              setTimeout(() => setSosArm(false), 4000);
              return;
            }
            setSosArm(false);
            send("SOS");
          }}
        >
          {sosArm ? "Nochmals tippen = SOS senden" : "SOS"}
          <small>Alarmiert nur die Crew · Notruf 144 / 112 selbst wählen</small>
        </button>
      </div>
      <div className="grid2">
        <a className="rbtn" href="tel:144" style={{ minHeight: 56, fontSize: 18, textDecoration: "none" }}>
          144 <small>Sanität CH</small>
        </a>
        <a className="rbtn" href="tel:112" style={{ minHeight: 56, fontSize: 18, textDecoration: "none" }}>
          112 <small>CH / Frankreich</small>
        </a>
      </div>
      <BrowserTracking snap={snap} role="rider" />
    </div>
  );
}
