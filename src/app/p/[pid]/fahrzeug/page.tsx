"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { use, useState } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { BottomNav, Gate, Warnings, useTheme } from "@/components/Shell";
import { stopById, EtaText } from "@/components/Panels";
import { BrowserTracking } from "@/components/BrowserTracking";
import { navLinks } from "@/lib/core/nav";
import { CREW_STATUS_LABEL } from "@/lib/core/eta";
import { PRECISION_LABEL } from "@/lib/core/stops";
import { formatAge, formatClock, formatDuration, formatEta, km } from "@/lib/core/time";
import { liveStatus } from "@/lib/core/tracking";
import { api } from "@/lib/client/api";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false });

/** Fahrzeug-Ansicht: Fokus auf die nächste Parkplatzeinfahrt. Der Fahrer bedient nur "Navigation öffnen". */
export default function VehicleView({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const state = useSnapshot(pid);
  const { snap } = state;
  const now = useNow(snap, state.fetchedAt);
  const [showMap, setShowMap] = useState(false);
  const [theme, toggle] = useTheme();
  if (!snap) return <Gate state={state}>{null}</Gate>;
  const next = snap.next;
  const stop = stopById(snap, next?.stopId);
  const a = next?.car.assessment;
  const leg = next?.car.leg;
  const car = snap.devices.find((d) => d.role === "vehicle");
  const carSt = liveStatus(car?.position?.deviceTime, now, snap.project.settings.thresholds, car?.trackingEnabled ?? false);
  const links = stop?.parking ? navLinks(stop.parking) : null;
  const durS = next?.car.arrivedAt ? 0 : a?.carEta ? (a.carEta - now) / 1000 : null;
  return (
    <div className="vehicle-view" data-testid="vehicle-view">
      <BottomNav snap={snap} />
      {snap.project.isDemo && <div className="demo-banner" style={{ borderRadius: 6 }}>DEMO · FIKTIVE PARKPLÄTZE UND STRECKEN</div>}
      {(!state.online || state.fromCache) && <div className="offline-banner">OFFLINE – Stand {state.fetchedAt ? formatClock(state.fetchedAt) : "?"} · Navi-Links funktionieren weiter</div>}
      <div className="spread small muted">
        <span>
          {formatClock(now)} · {snap.me.displayName} · Auto-GPS <span className={`badge ${carSt}`}>{carSt}</span>
        </span>
        <span className="row">
          <button className="btn sm ghost" onClick={toggle}>{theme === "dark" ? "☀" : "☾"}</button>
          {snap.me.permissions.includes("route.manage") && <Link className="desk-only" href={`/p/${pid}`}>Command Center</Link>}
        </span>
      </div>
      {stop ? (
        <>
          <div className="card">
            <div className="label">Ziel: Parkplatz-Einfahrt</div>
            <div className="huge" data-testid="vehicle-target">
              {stop.code} {stop.name}
            </div>
            <div className="small muted">
              {stop.parking ? `${stop.parking.lat.toFixed(5)}, ${stop.parking.lon.toFixed(5)}` : "kein Parkpin"} · {PRECISION_LABEL[stop.parkingPrecision]}
              {stop.isDemoPin && <span className="badge demo" style={{ marginLeft: 6 }}>FIKTIV</span>}
            </div>
            {stop.footpathNote && <div className="small">Fussweg zum Übergabepunkt: {stop.footpathNote}</div>}
            {stop.accessNotes && <div className="small muted">Zufahrt: {stop.accessNotes}</div>}
          </div>
          {links ? (
            <a className="navbtn" href={links.google} target="_blank" rel="noreferrer" data-testid="vehicle-nav">
              Autonavigation zum Parkplatz öffnen
            </a>
          ) : (
            <div className="alert critical">Kein Parkplatz-Pin – keine Navigation möglich.</div>
          )}
          {links && (
            <div className="grid2">
              <a className="navbtn alt" href={links.apple} target="_blank" rel="noreferrer">
                Apple Karten
              </a>
              <a className="navbtn alt" href={links.waze} target="_blank" rel="noreferrer">
                Waze
              </a>
            </div>
          )}
          <div className="grid2">
            <div className="card">
              <div className="label">Fahrzeit Auto</div>
              <div className="big">{next?.car.arrivedAt ? "vor Ort" : durS != null ? formatDuration(durS) : "unbekannt"}</div>
              <div className="small muted">
                {next?.car.remainingM != null ? `${km(next.car.remainingM)} auf der Autoroute` : "Distanz unbekannt"}
                <br />
                Verkehr: {leg?.ok ? (leg.trafficAware ? "berücksichtigt" : "keine Verkehrslage verfügbar") : "–"}
                {leg?.isDemo ? " · DEMO-Routing" : ""}
              </div>
              {leg && !leg.ok && <div className="alert warn small">Routing ausgefallen – keine Fahrzeit. Externe Navigation verwenden.</div>}
            </div>
            <div className="card">
              <div className="label">ETA Auto / Fahrer</div>
              <div style={{ fontSize: 22, fontWeight: 800 }} className="num">
                {a?.carEta ? formatEta(a.carEta, now) : "–"} / {next?.riderEta ? formatEta(next.riderEta.mid, now) : "–"}
              </div>
              <div className="small muted">
                Fahrer: <EtaText eta={next?.riderEta} now={now} manual={stop.riderEtaManual} />
              </div>
            </div>
          </div>
          <div className={`buffer ${a?.status ?? "unbekannt"}`} data-testid="vehicle-buffer">
            <div className="upper">{a ? CREW_STATUS_LABEL[a.status] : "unbekannt"}</div>
            <div className="huge">{a?.bufferS != null ? formatDuration(a.bufferS, true) : "–"}</div>
            <div className="small">Zeitpuffer inkl. {snap.project.settings.prepMin} min Parkieren & Vorbereiten</div>
            {a?.recommendedDepartureAt && (
              <div style={{ fontWeight: 700, marginTop: 4 }}>
                Abfahrt spätestens {formatEta(a.recommendedDepartureAt, now)} {a.departNow && "– JETZT LOSFAHREN"}
              </div>
            )}
          </div>
          {snap.me.permissions.includes("stops.operate") && !stop.crewArrivedAt && (
            <button className="navbtn alt" onClick={async () => { await api(`/api/p/${pid}/stops/${stop.id}/event`, { body: { ev: "crew_arrived" } }); state.reload(); }}>
              Am Parkplatz angekommen
            </button>
          )}
        </>
      ) : (
        <div className="card">Kein bestätigter nächster Stopp.</div>
      )}
      <Warnings items={snap.warnings.filter((w) => w.level !== "info")} max={4} />
      <button className="btn" onClick={() => setShowMap((v) => !v)}>
        {showMap ? "Karte ausblenden" : "Karte für Beifahrer zeigen"}
      </button>
      {showMap && (
        <div style={{ height: 380, position: "relative", borderRadius: 12, overflow: "hidden", border: "1px solid var(--border)" }}>
          <RaceMap snap={snap} now={now} mode="stopp" showDeviceCards={false} compact />
        </div>
      )}
      <details className="card">
        <summary><b>Alle Autoabschnitte (einzeln navigierbar)</b></summary>
        <table className="tbl">
          <tbody>
            {snap.plannedLegs.map((l) => {
              const to = stopById(snap, l.toStopId);
              const from = stopById(snap, l.fromStopId);
              return (
                <tr key={`${l.fromStopId}-${l.toStopId}`}>
                  <td>
                    {from?.code ?? "Start"} → <b>{to?.code} {to?.name}</b>
                    <div className="tiny muted">{l.ok ? `${km(l.distanceM)} · ${formatDuration(l.durationS)}${l.isDemo ? " (DEMO)" : ""}` : `Routing-Fehler: ${l.error}`}</div>
                  </td>
                  <td>{to?.parking && <a className="btn sm car" href={navLinks(to.parking).google} target="_blank" rel="noreferrer">Navi</a>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
      {car && (
        <div className="small muted">
          Letzte Autoposition: {car.position ? `${formatClock(car.position.deviceTime, true)} (${formatAge(car.position.deviceTime, now)})` : "keine"}
        </div>
      )}
      <BrowserTracking snap={snap} role="vehicle" />
    </div>
  );
}
