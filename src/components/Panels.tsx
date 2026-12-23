"use client";
import { useState } from "react";
import type { Snapshot, StopView } from "@/lib/core/snapshot";
import {
  formatAge,
  formatClock,
  formatDuration,
  formatEta,
  km,
  meters,
  num0,
} from "@/lib/core/time";
import { CREW_STATUS_LABEL, type Eta } from "@/lib/core/eta";
import {
  MESSAGE_TEMPLATES,
  DELIVERY_LABEL,
  type MessageCode,
} from "@/lib/core/messages";
import {
  PRECISION_LABEL,
  STOP_KIND_LABEL,
  STOP_STATUS_LABEL,
} from "@/lib/core/stops";
import { MATCH_STATE_LABEL } from "@/lib/core/progress";
import { navLinks } from "@/lib/core/nav";
import { toast } from "@/lib/client/toast";
import { liveStatus } from "@/lib/core/tracking";
import { api, uuid } from "@/lib/client/api";
import { enqueue } from "@/lib/client/outbox";
import { useOutbox } from "./Shell";

export const stopById = (snap: Snapshot, id: string | null | undefined) =>
  snap.stops.find((s) => s.id === id) ?? null;

export function EtaText({
  eta,
  now,
  manual,
}: {
  eta: Eta | null | undefined;
  now: number;
  manual?: boolean;
}) {
  if (!eta) return <span className="muted">unbekannt</span>;
  return (
    <span className="num">
      <b>{formatEta(eta.mid, now)}</b>
      {manual ? (
        <span className="badge warn" style={{ marginLeft: 4 }}>
          manuell
        </span>
      ) : (
        <span className="muted small">
          {" "}
          ({formatClock(eta.low)}–{formatClock(eta.high)})
        </span>
      )}
    </span>
  );
}

export function sendMessage(
  snap: Snapshot,
  code: MessageCode,
  body: string | null,
  stopId: string | null,
) {
  const id = uuid();
  enqueue({
    id,
    projectId: snap.project.id,
    url: `/api/p/${snap.project.id}/messages`,
    method: "POST",
    body: { id, code, body, stopId, createdAt: Date.now() },
    label: `Nachricht ${MESSAGE_TEMPLATES[code].radio}`,
    createdAt: Date.now(),
  });
  toast(
    code === "SOS"
      ? "SOS gesendet – zusätzlich Funk/Telefon!"
      : `Gesendet: ${MESSAGE_TEMPLATES[code].radio.replace(" Sx", "")}`,
    code === "SOS" ? "crit" : "ok",
  );
  return id;
}

export function queueAction(
  snap: Snapshot,
  label: string,
  url: string,
  body: unknown,
  method = "POST",
) {
  enqueue({
    id: uuid(),
    projectId: snap.project.id,
    url,
    method,
    body,
    label,
    createdAt: Date.now(),
  });
}

/* ======================= Einsatz: nächster Stopp ======================= */
export function NextStopPanel({
  snap,
  now,
  reload,
}: {
  snap: Snapshot;
  now: number;
  reload: () => void;
}) {
  const next = snap.next;
  const stop = stopById(snap, next?.stopId);
  const perms = new Set(snap.me.permissions);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, done = "Gespeichert") => {
    setBusy(true);
    try {
      await fn();
      toast(done);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "crit");
    } finally {
      setBusy(false);
      reload();
    }
  };
  if (!next || !stop)
    return (
      <div className="card">
        <h3>Nächster Stopp</h3>
        <div className="muted">
          Kein bestätigter nächster Stopp. Im Roadbook Parkplatz-Einfahrt und
          Treffpunkt setzen und bestätigen.
        </div>
      </div>
    );
  const a = next.car.assessment;
  const leg = next.car.leg;
  const alt = stopById(snap, next.skipSuggestion?.alternativeStopId);
  const links = stop.parking ? navLinks(stop.parking) : null;
  const riderSt = liveStatus(
    snap.devices.find((d) => d.role === "rider")?.position?.deviceTime,
    now,
    snap.project.settings.thresholds,
  );
  return (
    <div className="card nextstop" data-testid="next-stop">
      <div className="spread">
        <div className="label">Nächster Stopp</div>
        <span className="row">
          {stop.isDemoPin && <span className="badge demo">FIKTIV</span>}
          {stop.country === "FR" && <span className="badge info">FR</span>}
          <span className="badge outline">{STOP_KIND_LABEL[stop.kind]}</span>
        </span>
      </div>
      <div className="big" style={{ marginTop: 2 }}>
        {stop.code} {stop.name}
      </div>
      <div className="muted small">
        bei {km(stop.m)} · max. {stop.maxStopMin} min Stopp
      </div>

      <div className={`buffer ${a.status} compact`} data-testid="crew-buffer">
        <div className="upper">{CREW_STATUS_LABEL[a.status]}</div>
        <div className="big">
          {a.bufferS != null ? formatDuration(a.bufferS, true) : "–"}
        </div>
        {a.recommendedDepartureAt && (
          <div className="small">
            Crew-Abfahrt spätestens{" "}
            <b>{formatEta(a.recommendedDepartureAt, now)}</b>{" "}
            {a.departNow && <span className="badge crit">JETZT</span>}
          </div>
        )}
      </div>

      <div className="tiles">
        <div className="tile rider">
          <div className="label">Fahrer</div>
          <div className="big" data-testid="rider-dist">
            {km(next.riderDistM)}
          </div>
          <div className="small">
            an{" "}
            <EtaText
              eta={next.riderEta}
              now={now}
              manual={stop.riderEtaManual}
            />
          </div>
          {riderSt !== "LIVE" && (
            <div className="badge warn">GPS {riderSt}</div>
          )}
        </div>
        <div className="tile car">
          <div className="label">Auto</div>
          <div className="big" data-testid="car-dist">
            {next.car.arrivedAt
              ? "vor Ort"
              : next.car.remainingM != null
                ? km(next.car.remainingM)
                : "–"}
          </div>
          <div className="small">
            {next.car.arrivedAt ? (
              `seit ${formatClock(next.car.arrivedAt)}`
            ) : (
              <>
                an{" "}
                <b className="num">
                  {a.carEta ? formatEta(a.carEta, now) : "unbekannt"}
                </b>
              </>
            )}
          </div>
          {leg && !leg.ok && (
            <div className="badge crit">Routing ausgefallen</div>
          )}
        </div>
      </div>

      {next.skipSuggestion && (
        <div className="alert critical">
          <span>
            {next.skipSuggestion.reason}{" "}
            {alt ? (
              <>
                Vorschlag: {stop.code} auslassen →{" "}
                <b>
                  {alt.code} {alt.name}
                </b>{" "}
                (Fahrer-ETA{" "}
                {alt.riderEta ? formatEta(alt.riderEta.mid, now) : "?"}
                {!alt.active ? ", Fallback – wird aktiviert" : ""}).
              </>
            ) : (
              "Keine bestätigte Alternative vorhanden!"
            )}
          </span>
        </div>
      )}

      {links && (
        <div className="navrow">
          <a
            className="btn car solid"
            href={links.google}
            target="_blank"
            rel="noreferrer"
            data-testid="nav-google"
          >
            Navi starten
          </a>
          <a
            className="btn car"
            href={links.apple}
            target="_blank"
            rel="noreferrer"
          >
            Apple
          </a>
          <a
            className="btn car"
            href={links.waze}
            target="_blank"
            rel="noreferrer"
          >
            Waze
          </a>
        </div>
      )}

      {perms.has("stops.operate") && (
        <div className="actions">
          <button
            className="btn"
            disabled={busy || !!stop.crewArrivedAt}
            onClick={() =>
              act(
                () =>
                  api(`/api/p/${snap.project.id}/stops/${stop.id}/event`, {
                    body: { ev: "crew_arrived" },
                  }),
                "Crew am Parkplatz gemeldet",
              )
            }
          >
            {stop.crewArrivedAt ? "✓ Crew da" : "Crew am Parkplatz"}
          </button>
          <button
            className="btn"
            disabled={busy || !!stop.riderArrivedAt}
            onClick={() =>
              act(
                () =>
                  api(`/api/p/${snap.project.id}/stops/${stop.id}/event`, {
                    body: { ev: "rider_arrived" },
                  }),
                "Fahrer angekommen",
              )
            }
          >
            {stop.riderArrivedAt ? "✓ Fahrer da" : "Fahrer angekommen"}
          </button>
          <button
            className="btn primary"
            disabled={busy || stop.status !== "confirmed"}
            data-testid="complete-stop"
            onClick={() =>
              act(
                () =>
                  api(`/api/p/${snap.project.id}/stops/${stop.id}/status`, {
                    body: { to: "done" },
                  }),
                `${stop.code} abgeschlossen – nächster Stopp aktiv`,
              )
            }
          >
            Stopp abschliessen
          </button>
          <button
            className="btn danger"
            disabled={busy}
            data-testid="skip-stop"
            onClick={() => {
              if (
                !confirm(
                  `${stop.code} ${stop.name} wirklich auslassen? Nächster Stopp, Autoroute, Distanzen, Verpflegung und ETAs werden neu berechnet.`,
                )
              )
                return;
              void act(async () => {
                await api(`/api/p/${snap.project.id}/stops/${stop.id}/status`, {
                  body: { to: "skipped" },
                });
                if (alt && !alt.active)
                  await api(`/api/p/${snap.project.id}/stops/${alt.id}`, {
                    method: "PATCH",
                    body: { version: alt.version, patch: { active: true } },
                  });
              }, `${stop.code} ausgelassen – alles neu berechnet`);
            }}
          >
            Stopp auslassen
          </button>
        </div>
      )}

      <details className="more">
        <summary>Details, ETA manuell, Annahmen</summary>
        <div className="small muted col" style={{ gap: 2, marginTop: 6 }}>
          <div>Parkplatz: {PRECISION_LABEL[stop.parkingPrecision]}</div>
          <div>
            Fahrer-Distanz entlang der GPX
            {next.riderAirM != null ? ` · Luftlinie ${km(next.riderAirM)}` : ""}
          </div>
          {leg?.ok && (
            <div>
              Auto: {leg.isDemo ? "DEMO-Routing (synthetisch)" : leg.provider} ·{" "}
              {leg.trafficAware ? "mit Verkehrslage" : "ohne Verkehrslage"}
              {next.car.airM != null && !next.car.arrivedAt
                ? ` · Luftlinie ${km(next.car.airM)}`
                : ""}
            </div>
          )}
          <div>
            Puffer = früheste Fahrer-Ankunft − (Auto-Ankunft +{" "}
            {snap.project.settings.prepMin} min Parkieren/Vorbereiten)
          </div>
        </div>
        {perms.has("eta.override") && (
          <EtaOverride snap={snap} stop={stop} reload={reload} />
        )}
        <ul
          className="small muted"
          style={{ paddingLeft: 16, margin: "6px 0 0" }}
        >
          {snap.race.assumptions.map((x) => (
            <li key={x}>{x}</li>
          ))}
          {snap.progress && (
            <li>Streckenzuordnung: {MATCH_STATE_LABEL[snap.progress.state]}</li>
          )}
        </ul>
      </details>
    </div>
  );
}

function EtaOverride({
  snap,
  stop,
  reload,
}: {
  snap: Snapshot;
  stop: StopView;
  reload: () => void;
}) {
  const [v, setV] = useState("");
  const set = async (at: number | null) => {
    await api(`/api/p/${snap.project.id}/stops/${stop.id}/eta`, {
      body: { at },
    });
    reload();
  };
  return (
    <div className="row" style={{ marginTop: 8 }}>
      <span className="small muted">ETA manuell:</span>
      <input
        type="text"
        placeholder="HH:MM"
        value={v}
        onChange={(e) => setV(e.target.value)}
        style={{ width: 80 }}
      />
      <button
        className="btn sm"
        onClick={() => {
          const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
          if (!m) return alert("Format HH:MM");
          const base = stop.riderEta?.mid ?? snap.clock.now;
          // gleiche Kalenderzeit in Europe/Zurich; nächster passender Zeitpunkt nach "jetzt"
          let t = base - (base % 60000);
          for (let i = 0; i < 48 * 60; i++) {
            const c = t + (i - 12 * 60) * 60000;
            const s = new Intl.DateTimeFormat("de-CH", {
              timeZone: "Europe/Zurich",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            }).format(new Date(c));
            if (
              s === `${m[1].padStart(2, "0")}:${m[2]}` &&
              c > snap.clock.now - 3600000
            ) {
              t = c;
              break;
            }
          }
          void set(t);
        }}
      >
        setzen
      </button>
      {stop.riderEtaManual && (
        <button className="btn sm ghost" onClick={() => void set(null)}>
          Modell verwenden
        </button>
      )}
    </div>
  );
}

/* ======================= Rennübersicht ======================= */
export function RaceSummary({ snap, now }: { snap: Snapshot; now: number }) {
  const r = snap.race;
  const p = snap.progress;
  return (
    <div className="card" data-testid="race-summary">
      <h3>Rennen</h3>
      <dl className="kv">
        <dt>Renn-km (entlang GPX)</dt>
        <dd>{p ? km(p.m) : "–"}</dd>
        <dt>bis Ziel (entlang GPX)</dt>
        <dd>
          {p
            ? km(p.remainingM)
            : snap.route
              ? km(snap.route.stats.totalM)
              : "–"}
        </dd>
        <dt>Prognose Ziel</dt>
        <dd>{r.finishEta ? <EtaText eta={r.finishEta} now={now} /> : "–"}</dd>
        <dt>vs. 20-h-Ziel</dt>
        <dd
          style={{
            color:
              r.deltaVsTargetS != null && r.deltaVsTargetS > 0
                ? "var(--warn)"
                : "var(--ok)",
          }}
        >
          {r.deltaVsTargetS != null
            ? formatDuration(r.deltaVsTargetS, true)
            : "–"}
        </dd>
        <dt>Verstrichen</dt>
        <dd>{formatDuration(r.elapsedS)}</dd>
        <dt>Im Sattel / Standzeit</dt>
        <dd>
          {formatDuration(r.movingS)} / {formatDuration(r.standS)}
        </dd>
        <dt>Nächster Pass</dt>
        <dd>
          {r.nextPass
            ? `${r.nextPass.name} in ${km(r.nextPass.inM)}${r.nextPass.ele ? ` (${num0(r.nextPass.ele)} m)` : ""}`
            : "–"}
        </dd>
        <dt>Letzter Support vor langem Abschnitt</dt>
        <dd>
          {r.lastSafeSupport
            ? `${r.lastSafeSupport.stopCode ?? "Start"} → ${km(r.lastSafeSupport.gapM, 0)} ohne Support`
            : "–"}
        </dd>
        <dt>Land</dt>
        <dd>{r.country === "FR" ? "Frankreich (Notruf 112)" : "Schweiz"}</dd>
      </dl>
    </div>
  );
}

/* ======================= Nachrichten ======================= */
export function MessagesPanel({
  snap,
  now,
  reload,
  compact,
}: {
  snap: Snapshot;
  now: number;
  reload: () => void;
  compact?: boolean;
}) {
  const outbox = useOutbox().filter(
    (o) => o.projectId === snap.project.id && o.url.endsWith("/messages"),
  );
  const [text, setText] = useState("");
  const next = snap.next?.stopId ?? null;
  const perms = new Set(snap.me.permissions);
  const codes: MessageCode[] = [
    "ETA20",
    "FOOD",
    "MECH",
    "COLD",
    "HOT",
    "STOP",
    "MISSED",
    "OK",
    "SOS",
  ];
  return (
    <div className="card" data-testid="messages">
      <h3>Nachrichten</h3>
      <div className="alert info small" style={{ marginBottom: 8 }}>
        Web-Nachrichten ersetzen weder Funk noch Notruf. Bei Notlage:
        Funk/Telefon und selbst 144 / 112 wählen.
      </div>
      {perms.has("messages.send") && (
        <>
          <div className="row wrap">
            {codes.map((c) => (
              <button
                key={c}
                className={`btn sm ${c === "SOS" ? "danger" : ""}`}
                onClick={() => {
                  if (
                    c === "SOS" &&
                    !confirm(
                      "SOS senden? Dies alarmiert nur die Crew in der App – KEIN Notruf.",
                    )
                  )
                    return;
                  sendMessage(snap, c, null, next);
                  setTimeout(reload, 600);
                }}
              >
                {MESSAGE_TEMPLATES[c].radio.replace(
                  "Sx",
                  stopById(snap, next)?.code ?? "Sx",
                )}
              </button>
            ))}
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <input
              type="text"
              placeholder="Freitext …"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              className="btn sm primary"
              disabled={!text.trim()}
              onClick={() => {
                sendMessage(snap, "TEXT", text.trim(), next);
                setText("");
                setTimeout(reload, 600);
              }}
            >
              senden
            </button>
          </div>
          <button
            className="btn sm"
            style={{ marginTop: 6 }}
            onClick={async () => {
              await api(`/api/p/${snap.project.id}/radio`, { body: {} });
              reload();
            }}
          >
            Funkkontakt jetzt protokollieren
          </button>
        </>
      )}
      {perms.has("data.delete") && snap.messages.length > 0 && (
        <button
          className="btn sm danger"
          style={{ marginTop: 8 }}
          data-testid="messages-delete-all"
          onClick={async () => {
            if (
              !confirm(
                `Alle ${snap.messages.length} Nachrichten für alle Crew-Mitglieder endgültig löschen?`,
              )
            )
              return;
            await api(`/api/p/${snap.project.id}/messages`, {
              method: "DELETE",
              body: {},
            });
            toast("Alle Nachrichten gelöscht");
            reload();
          }}
        >
          Alle Nachrichten löschen
        </button>
      )}
      <div
        className="col"
        style={{
          marginTop: 8,
          maxHeight: compact ? 260 : undefined,
          overflowY: "auto",
        }}
      >
        {outbox.map((o) => (
          <div
            key={o.id}
            className="small"
            style={{ borderLeft: "3px solid var(--warn)", paddingLeft: 6 }}
          >
            <b>{o.label}</b> ·{" "}
            <span className="badge warn">
              {o.state === "konflikt" ? "Konflikt" : "nicht zugestellt"}
            </span>
          </div>
        ))}
        {snap.messages.map((m) => {
          const t = MESSAGE_TEMPLATES[m.code];
          const acked = m.acks.some((a) => a.userId === snap.me.id);
          const stop = stopById(snap, m.stopId);
          return (
            <div
              key={m.id}
              className="small"
              style={{
                borderLeft: `3px solid ${t.severity === "critical" ? "var(--crit)" : t.severity === "warn" ? "var(--warn)" : "var(--border)"}`,
                paddingLeft: 6,
              }}
            >
              <div className="spread">
                <b>
                  {t.radio.replace("Sx", stop?.code ?? "Sx")}{" "}
                  {m.body ? `– ${m.body}` : ""}
                </b>
                <span className="muted num">{formatClock(m.createdAt)}</span>
              </div>
              <div className="muted">
                {m.senderLabel} · {formatAge(m.createdAt, now)} ·{" "}
                {DELIVERY_LABEL[m.delivery]}
                {m.acks.length
                  ? ` (${m.acks.map((a) => a.name).join(", ")})`
                  : ""}
              </div>
              {!acked && perms.has("messages.read") && (
                <button
                  className="btn sm"
                  onClick={async () => {
                    await api(
                      `/api/p/${snap.project.id}/messages/${m.id}/ack`,
                      { body: {} },
                    );
                    reload();
                  }}
                >
                  quittieren
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ======================= Rocky-Talkie Race Card ======================= */
export function RaceCard() {
  const codes: MessageCode[] = [
    "ETA20",
    "FOOD",
    "MECH",
    "COLD",
    "HOT",
    "STOP",
    "MISSED",
    "SOS",
  ];
  return (
    <div className="card racecard" data-testid="racecard">
      <h3>Race Card · Funk (Rocky Talkie)</h3>
      <table>
        <tbody>
          {codes.map((c) => (
            <tr key={c}>
              <td>{MESSAGE_TEMPLATES[c].radio}</td>
              <td>{MESSAGE_TEMPLATES[c].meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tiny muted" style={{ marginTop: 6 }}>
        Kanal und Ersatzkanal vorab festlegen. Bei fehlender Antwort: Telefon.
        Funk ersetzt keinen Notruf.
      </div>
    </div>
  );
}

/* ======================= Verpflegung / Pickliste ======================= */
export function FuelPanel({
  snap,
  now,
  reload,
}: {
  snap: Snapshot;
  now: number;
  reload: () => void;
}) {
  const f = snap.fuel;
  if (!f) return null;
  const ns = f.nextSection;
  const stop = stopById(snap, ns?.stopId);
  const to = stopById(snap, ns?.toStopId);
  const handovers = f.handovers.filter((h) => h.stopId === ns?.stopId);
  const perms = new Set(snap.me.permissions);
  const prepare = async () => {
    if (!ns) return;
    const items = ns.pack.items.map((i) => {
      const prod =
        f.products.find(
          (p) =>
            p.kind === i.kind &&
            (i.kind !== "gel" || Math.abs(p.carbsG - i.carbsG) < 1),
        ) ??
        (i.kind === "gel"
          ? f.products.find(
              (p) =>
                (p.kind === "chew" || p.kind === "gel") &&
                Math.abs(p.carbsG - i.carbsG) < 1,
            )
          : undefined);
      return {
        label: i.label,
        qty: i.qty,
        carbsG: i.carbsG,
        sodiumMg: i.sodiumMg,
        fluidMl: i.fluidMl,
        productId: prod?.id ?? null,
      };
    });
    await api(`/api/p/${snap.project.id}/stops/${ns.stopId}/handover`, {
      body: { items },
    });
    reload();
  };
  return (
    <div className="col">
      {f.current && (
        <div className={`card ${f.current.rangeOk ? "" : "emergency"}`}>
          <h3>Aktueller Abschnitt</h3>
          <div className="small">
            Bedarf bis {stopById(snap, f.current.toStopId)?.code} (bei aktueller
            ETA, {formatDuration(f.current.need.durationS)}): ca.{" "}
            <b>{Math.round(f.current.need.carbsG)} g KH</b>,{" "}
            {(f.current.need.fluidMlMin / 1000).toFixed(1)}–
            {(f.current.need.fluidMlMax / 1000).toFixed(1)} l
          </div>
          <div className="small muted">
            Übergeben am letzten Stopp: {Math.round(f.current.handed.carbsG)} g
            KH · {(f.current.handed.fluidMl / 1000).toFixed(2)} l ·{" "}
            {Math.round(f.current.handed.sodiumMg)} mg Na
          </div>
          {f.current.message && (
            <div className="alert warn small">{f.current.message}</div>
          )}
        </div>
      )}
      {ns && stop && (
        <div className="card" data-testid="picklist">
          <h3>Pickliste · für {stop.code} bereitlegen</h3>
          <div className="small muted">
            Abschnitt {stop.code} → {to ? `${to.code} ${to.name}` : "Ziel"}:{" "}
            {formatDuration(ns.need.durationS)} bei aktueller ETA
          </div>
          <div className="small">
            Bedarf ≈ {Math.round(ns.need.carbsG)} g KH ·{" "}
            {(ns.need.fluidMlMin / 1000).toFixed(1)}–
            {(ns.need.fluidMlMax / 1000).toFixed(1)} l ·{" "}
            {Math.round(ns.need.sodiumMg)} mg Na
          </div>
          <table className="tbl" style={{ marginTop: 6 }}>
            <tbody>
              {ns.pack.items.map((i) => (
                <tr key={i.label}>
                  <td style={{ width: 40 }}>
                    <b>{i.qty}×</b>
                  </td>
                  <td>{i.label}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="small">
            Paket: <b>{ns.pack.totals.carbsG} g KH</b> ·{" "}
            {(ns.pack.totals.fluidMl / 1000).toFixed(2).replace(".", ",")} l ·{" "}
            {ns.pack.totals.sodiumMg} mg Na
          </div>
          {ns.pack.warnings.map((w) => (
            <div key={w} className="alert warn small">
              {w}
            </div>
          ))}
          <div className="tiny muted" style={{ marginTop: 4 }}>
            Richtwerte zur Planung – individuell erproben, keine medizinische
            Empfehlung und keine Trinkpflicht.
          </div>
          {perms.has("material.confirm") && (
            <button
              className="btn sm"
              style={{ marginTop: 6 }}
              onClick={prepare}
              data-testid="prepare-handover"
            >
              {handovers.length
                ? "Übergabe neu aus Pickliste"
                : "Übergabe vorbereiten"}
            </button>
          )}
        </div>
      )}
      {handovers.length > 0 && (
        <HandoverList snap={snap} stopId={ns!.stopId} reload={reload} />
      )}
      <MaterialChecklist snap={snap} stop={stop} reload={reload} />
      <div className="card">
        <h3>Restbestand im Auto</h3>
        <table className="tbl">
          <tbody>
            {f.inventory.map((i) => (
              <tr key={i.productId}>
                <td>{i.name}</td>
                <td style={{ textAlign: "right" }}>
                  <b
                    style={{
                      color: i.remaining <= 2 ? "var(--crit)" : undefined,
                    }}
                  >
                    {i.remaining}
                  </b>{" "}
                  / {i.initial} {i.unit}
                </td>
              </tr>
            ))}
            {!f.inventory.length && (
              <tr>
                <td className="muted">
                  Kein Bestand erfasst (Roadbook → Verpflegung).
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="tiny muted">Stand {formatClock(now)}</div>
    </div>
  );
}

export function HandoverList({
  snap,
  stopId,
  reload,
}: {
  snap: Snapshot;
  stopId: string;
  reload: () => void;
}) {
  const items = snap.fuel?.handovers.filter((h) => h.stopId === stopId) ?? [];
  const perms = new Set(snap.me.permissions);
  return (
    <div className="card" data-testid="handovers">
      <h3>Übergabe {stopById(snap, stopId)?.code} – geplant / tatsächlich</h3>
      {items.map((h) => (
        <HandoverRow
          key={h.id}
          h={h}
          disabled={!perms.has("material.confirm")}
          onConfirm={(q) => queueAndReload(snap, h.id, q, reload)}
        />
      ))}
    </div>
  );
}
function queueAndReload(
  snap: Snapshot,
  id: string,
  q: number,
  reload: () => void,
) {
  queueAction(
    snap,
    `Übergabe bestätigen (${q})`,
    `/api/p/${snap.project.id}/handovers/${id}`,
    { actualQty: q },
  );
  setTimeout(reload, 600);
}
function HandoverRow({
  h,
  onConfirm,
  disabled,
}: {
  h: NonNullable<Snapshot["fuel"]>["handovers"][number];
  onConfirm: (q: number) => void;
  disabled: boolean;
}) {
  const [q, setQ] = useState(h.actualQty ?? h.plannedQty);
  return (
    <div className="spread small" style={{ padding: "3px 0" }}>
      <label className="check grow">
        <input
          type="checkbox"
          checked={h.confirmedAt != null}
          disabled={disabled}
          onChange={() => onConfirm(q)}
          data-testid="handover-check"
        />
        <span>
          {h.label} <span className="muted">geplant {h.plannedQty}</span>
        </span>
      </label>
      <input
        type="number"
        min={0}
        max={99}
        value={q}
        onChange={(e) => setQ(Number(e.target.value))}
        style={{ width: 56 }}
        disabled={disabled}
      />
      {h.confirmedAt != null && (
        <span className="badge ok">übergeben {h.actualQty}</span>
      )}
    </div>
  );
}

export function MaterialChecklist({
  snap,
  stop,
  reload,
}: {
  snap: Snapshot;
  stop: StopView | null;
  reload: () => void;
}) {
  if (!stop) return null;
  const perms = new Set(snap.me.permissions);
  const toggle = async (i: number) => {
    const mats = stop.materials.map((m, j) =>
      j === i ? { ...m, done: !m.done } : m,
    );
    try {
      await api(`/api/p/${snap.project.id}/stops/${stop.id}`, {
        method: "PATCH",
        body: { version: stop.version, patch: { materials: mats } },
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
    reload();
  };
  return (
    <div className="card" data-testid="materials">
      <h3>Material & Checkliste {stop.code}</h3>
      {stop.materials.map((m, i) => (
        <label key={m.label} className="check">
          <input
            type="checkbox"
            checked={m.done}
            disabled={!perms.has("stops.edit")}
            onChange={() => void toggle(i)}
          />
          <span style={{ textDecoration: m.done ? "line-through" : undefined }}>
            {m.label}
          </span>
        </label>
      ))}
      {!stop.materials.length && (
        <div className="small muted">Keine Materialien erfasst.</div>
      )}
    </div>
  );
}

/* ======================= Zeitachse ======================= */
export function Timeline({
  snap,
  now,
  onSelect,
}: {
  snap: Snapshot;
  now: number;
  onSelect?: (id: string) => void;
}) {
  const total = snap.route?.stats.totalM ?? 529400;
  const pct = (m: number) =>
    `${Math.max(0, Math.min(100, (m / total) * 100))}%`;
  const riderM = snap.progress?.m ?? 0;
  return (
    <div className="timeline" data-testid="timeline">
      <div className="tl-scroll">
        <div className="tl-track">
          <div className="tl-line" />
          <div className="tl-progress" style={{ width: pct(riderM) }} />
          {snap.stops
            .filter(
              (s) =>
                s.active || s.status === "skipped" || s.kind === "fallback",
            )
            .map((s) => (
              <div
                key={s.id}
                className={`tl-stop ${s.id === snap.next?.stopId ? "next" : ""} ${!["confirmed", "done"].includes(s.status) ? "unconfirmed" : ""} ${s.status} ${s.kind === "fallback" ? "fallback" : ""}`}
                style={{ left: pct(s.m) }}
                onClick={() => onSelect?.(s.id)}
                title={`${s.code} ${s.name} · ${STOP_STATUS_LABEL[s.status]}`}
              >
                <b>{s.code}</b>
                <div className="pip" />
                <span className="muted num">
                  {s.riderEta && !s.passed
                    ? formatEta(s.riderEta.mid, now).split(" ")[0]
                    : s.status === "done"
                      ? "✓"
                      : `km ${Math.round(s.m / 1000)}`}
                </span>
              </div>
            ))}
          <div
            className="tl-rider"
            style={{ left: pct(riderM) }}
            title={`Fahrer km ${(riderM / 1000).toFixed(1)}`}
          />
        </div>
      </div>
      <UpcomingEtas snap={snap} now={now} riderM={riderM} onSelect={onSelect} />
    </div>
  );
}

/** Zeitschätzung bis zu den nächsten Verpflegungspunkten (aus der Fahrer-ETA, mit Spanne). */
function UpcomingEtas({
  snap,
  now,
  riderM,
  onSelect,
}: {
  snap: Snapshot;
  now: number;
  riderM: number;
  onSelect?: (id: string) => void;
}) {
  const upcoming = snap.stops
    .filter(
      (s) =>
        s.active &&
        !s.passed &&
        s.status !== "skipped" &&
        s.status !== "done" &&
        s.kind !== "fallback" &&
        s.m > riderM - 50,
    )
    .slice(0, 3);
  if (!snap.route) return null;
  if (!upcoming.length)
    return (
      <div className="tl-etas">
        <span className="small muted">
          Keine weiteren Verpflegungspunkte bis zum Ziel.
        </span>
      </div>
    );
  return (
    <div className="tl-etas" data-testid="upcoming-etas">
      {upcoming.map((s, i) => {
        const eta = s.riderEta;
        const inS = eta
          ? Math.max(0, Math.round((eta.mid - now) / 1000))
          : null;
        return (
          <button
            key={s.id}
            className={`tl-eta ${i === 0 ? "first" : ""}`}
            onClick={() => onSelect?.(s.id)}
          >
            <span className="small muted">
              {i === 0 ? "Nächste Verpflegung" : "danach"} · <b>{s.code}</b>{" "}
              {s.name}
            </span>
            <span className="big num">
              {inS != null ? `in ${formatDuration(inS)}` : "ETA offen"}
            </span>
            <span className="small muted num">
              {eta ? (
                <>
                  an <b>{formatEta(eta.mid, now)}</b> ({formatClock(eta.low)}–
                  {formatClock(eta.high)}) ·{" "}
                </>
              ) : null}
              {km(Math.max(0, s.m - riderM))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ======================= Roadbook kompakt ======================= */
export function RoadbookTable({
  snap,
  now,
  selected,
  onSelect,
}: {
  snap: Snapshot;
  now: number;
  selected?: string | null;
  onSelect?: (id: string) => void;
}) {
  return (
    <table className="tbl" data-testid="roadbook-table">
      <thead>
        <tr>
          <th>Stopp</th>
          <th>km</th>
          <th>Status</th>
          <th>Fahrer-ETA</th>
          <th>Crew</th>
        </tr>
      </thead>
      <tbody>
        {snap.stops.map((s) => (
          <tr
            key={s.id}
            className={`${s.id === snap.next?.stopId ? "next" : ""} ${s.id === selected ? "sel" : ""} ${s.passed || !s.active || s.status === "skipped" ? "dim" : ""}`}
            onClick={() => onSelect?.(s.id)}
            style={{ cursor: "pointer" }}
          >
            <td>
              <b>{s.code}</b> {s.name}
              <div className="tiny muted">
                {STOP_KIND_LABEL[s.kind]}
                {s.isDemoPin ? " · FIKTIV" : ""}
                {!s.parking
                  ? " · kein Parkpin"
                  : s.parkingPrecision !== "verified"
                    ? " · Pin ungeprüft"
                    : ""}
              </div>
            </td>
            <td className="num">{(s.m / 1000).toFixed(0)}</td>
            <td>
              <span
                className={`badge ${s.status === "confirmed" ? "ok" : s.status === "skipped" ? "crit" : s.status === "done" ? "info" : "warn"}`}
              >
                {STOP_STATUS_LABEL[s.status]}
              </span>
            </td>
            <td className="num">
              {s.status === "done"
                ? formatClock(s.riderDepartedAt)
                : s.riderEta
                  ? formatEta(s.riderEta.mid, now)
                  : "–"}
            </td>
            <td className="num">
              {s.crewArrivedAt ? `✓ ${formatClock(s.crewArrivedAt)}` : "–"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function fmtM(m: number | null | undefined) {
  return meters(m);
}
