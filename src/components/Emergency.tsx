"use client";
import { useState } from "react";
import type { Snapshot } from "@/lib/core/snapshot";
import { formatAge, formatClock, km } from "@/lib/core/time";
import { liveStatus } from "@/lib/core/tracking";
import { navLinks } from "@/lib/core/nav";
import { ROLE_LABEL, type Role } from "@/lib/core/permissions";
import { stopById } from "./Panels";

const CHECKLISTS: Record<string, string[]> = {
  Sturz: ["Eigene Sicherheit, Unfallstelle sichern (Warnweste, Licht)", "Ansprechbar? Atmung? → sonst sofort 144 (CH) / 112", "Nicht bewegen bei Verdacht auf Wirbelsäulenverletzung", "Wärmeschutz, Position an Notruf durchgeben (Koordinaten unten)", "Erst weiterfahren, wenn klar beurteilt – Aufgabe ist eine Option"],
  Defekt: ["Fahrer sicher abseits der Fahrbahn?", "Art des Defekts per Funk/Telefon klären (Reifen, Kette, Schaltung, AXS-Akku)", "Werkzeug/Ersatzrad/Ersatzakku bereitlegen", "Nächsten STRASSEN-erreichbaren Treffpunkt wählen, nicht auf Radroute folgen"],
  Kälte: ["Trockene Kleidung, Regenjacke, Handschuhe bereit", "Warmes Getränk, Abfahrten mit Weste", "Zittern/Verwirrtheit → Fahrt unterbrechen, aufwärmen im Auto"],
  Hitze: ["Schatten, Kühlung (nasse Tücher, Eis)", "Flüssigkeit und Natrium nach Bedarf – keine Trinkpflicht", "Kopfschmerz, Übelkeit, Verwirrtheit → Pause, ggf. Notruf"],
  Aufgabe: ["Fahrer sicher aufnehmen: legaler Halteplatz", "Rad sichern, Fahrer warm/trocken", "Tracking stoppen, Kontakte informieren"],
  "Verpasster Treffpunkt": ["MISSED Sx funken", "Nächsten bestätigten Fallback ansagen", "Crew fährt über die STRASSE dorthin – nicht auf der Radroute", "Bei Funkloch: vereinbarte Wartezeit, dann Telefon"],
};

export function EmergencyPanel({ snap, now }: { snap: Snapshot; now: number }) {
  const e = snap.emergency;
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!e) return null;
  const fix = e.riderLastFix;
  const st = liveStatus(fix?.deviceTime, now, snap.project.settings.thresholds);
  const next = stopById(snap, e.nextReachableStopId);
  const prev = stopById(snap, e.prevReachableStopId);
  const coords = fix ? `${fix.lat.toFixed(5)}, ${fix.lon.toFixed(5)}` : null;
  return (
    <div className="card emergency col" data-testid="emergency">
      <div className="spread">
        <h3 style={{ margin: 0, color: "var(--crit)" }}>Notfall</h3>
        <span className="badge crit">Keine automatische Alarmierung</span>
      </div>
      <div className="grid2">
        <a className="callbtn" href="tel:144" data-testid="call-144">
          144<small>Sanität Schweiz</small>
        </a>
        <a className="callbtn" href="tel:112">
          112<small>Euronotruf CH</small>
        </a>
        <a className={`callbtn fr`} href="tel:112" style={{ gridColumn: "span 2", minHeight: 56, fontSize: 20 }}>
          112 Frankreich <small>{e.country === "FR" ? "Fahrer vermutlich in FRANKREICH" : "nach Grenzübertritt"}</small>
        </a>
      </div>
      <div className="small muted">Diese App meldet nichts an Rettungsdienste. „Hilfe ist unterwegs“ erst, wenn der Notruf es bestätigt hat.</div>
      <div>
        <div className="label">Letzte bestätigte Fahrerposition</div>
        {fix ? (
          <>
            <div className="row">
              <span className="mono big" style={{ fontSize: 20 }} data-testid="emergency-coords">
                {coords}
              </span>
              <button
                className="btn sm"
                onClick={async () => {
                  await navigator.clipboard?.writeText(coords!).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? "kopiert" : "kopieren"}
              </button>
            </div>
            <div className="small">
              <span className={`badge ${st}`}>{st}</span> {formatClock(fix.deviceTime, true)} · <b>{formatAge(fix.deviceTime, now)}</b> · ±{fix.accuracyM != null ? Math.round(fix.accuracyM) : "?"} m · km {e.riderLastM != null ? km(e.riderLastM) : "–"}
            </div>
            {st !== "LIVE" && <div className="alert warn small">Position ist NICHT aktuell. Fahrer kann sich seitdem bewegt haben. Keine Schätzung auf der Strecke.</div>}
          </>
        ) : (
          <div className="muted">Keine Position vorhanden.</div>
        )}
      </div>
      <div className="small">
        Letzter Funkkontakt: <b>{e.lastRadioAt ? `${formatClock(e.lastRadioAt)} (${formatAge(e.lastRadioAt, now)})${e.lastRadioBy ? ` · ${e.lastRadioBy}` : ""}` : "nicht protokolliert"}</b>
      </div>
      <div className="small">
        <div className="label">Über die Strasse erreichbar (bestätigt)</div>
        {next ? (
          <div className="spread">
            <span>
              → <b>{next.code} {next.name}</b> (km {km(next.m)})
            </span>
            {next.parking && (
              <a className="btn sm car" href={navLinks(next.parking).google} target="_blank" rel="noreferrer">
                Navi
              </a>
            )}
          </div>
        ) : (
          <div className="muted">kein bestätigter Treffpunkt voraus</div>
        )}
        {prev && (
          <div className="spread">
            <span>
              ← zurück: {prev.code} {prev.name}
            </span>
            {prev.parking && (
              <a className="btn sm car" href={navLinks(prev.parking).google} target="_blank" rel="noreferrer">
                Navi
              </a>
            )}
          </div>
        )}
      </div>
      <div>
        <div className="label">Kontakte</div>
        {e.contacts.map((c) => (
          <div key={c.name + c.role} className="spread small">
            <span>
              {c.name} <span className="muted">· {ROLE_LABEL[c.role as Role] ?? c.role}</span>
            </span>
            {c.phone ? (
              <a className="btn sm" href={`tel:${c.phone.replace(/\s/g, "")}`}>
                {c.phone}
              </a>
            ) : (
              <span className="muted">keine Nummer</span>
            )}
          </div>
        ))}
        {e.backup && (
          <div className="spread small">
            <span>
              <b>Backup:</b> {e.backup.name}
            </span>
            <a className="btn sm" href={`tel:${e.backup.phone.replace(/\s/g, "")}`}>
              {e.backup.phone}
            </a>
          </div>
        )}
        {e.notes && <div className="small muted">{e.notes}</div>}
      </div>
      <div>
        <div className="label">Checklisten</div>
        <div className="row wrap">
          {Object.keys(CHECKLISTS).map((k) => (
            <button key={k} className={`btn sm ${open === k ? "active" : ""}`} onClick={() => setOpen(open === k ? null : k)}>
              {k}
            </button>
          ))}
        </div>
        {open && (
          <ol className="small" style={{ paddingLeft: 18 }}>
            {CHECKLISTS[open].map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
