"use client";
import dynamic from "next/dynamic";
import { use, useEffect, useMemo, useState } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { Gate, TopBar } from "@/components/Shell";
import { RoadbookTable, stopById } from "@/components/Panels";
import { DemoPanel } from "@/components/DemoPanel";
import { api, HttpError } from "@/lib/client/api";
import type { Snapshot, StopView } from "@/lib/core/snapshot";
import { canConfirm, PRECISION_LABEL, STOP_KIND_LABEL, STOP_STATUS_LABEL, type StopStatus } from "@/lib/core/stops";
import { formatClock, formatFull, km, meters, num0 } from "@/lib/core/time";
import type { FollowMode } from "@/components/RaceMap";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false });

type Tab = "route" | "stopps" | "verpflegung" | "einstellungen";

export default function RoadbookPage({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const state = useSnapshot(pid);
  const { snap } = state;
  const now = useNow(snap, state.fetchedAt);
  const [tab, setTab] = useState<Tab>("stopps");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && ["route", "stopps", "verpflegung", "einstellungen"].includes(t)) setTab(t as Tab);
  }, []);
  const [sel, setSel] = useState<string | null>(null);
  const [pick, setPick] = useState<"rider" | "parking" | null>(null);
  const [picked, setPicked] = useState<{ kind: "rider" | "parking"; lat: number; lon: number } | null>(null);
  const [mode, setMode] = useState<FollowMode>("strecke");
  return (
    <Gate state={state}>
      {snap && (
        <div className="app" style={{ gridTemplateRows: "auto 1fr" }}>
          <div>
            <TopBar snap={snap} now={now} state={state}>
              <DemoPanel snap={snap} reload={state.reload} />
            </TopBar>
          </div>
          <div className="ccc rb">
            <RaceMap
              snap={snap}
              now={now}
              mode={mode}
              onModeChange={setMode}
              showDeviceCards={false}
              pickMode={pick}
              focusStopId={sel}
              onPick={(p) => {
                if (!pick) return;
                setPicked({ kind: pick, ...p });
                setPick(null);
              }}
            />
            <div className="scroll rb-side">
              <div className="panel" style={{ width: "100%", border: 0, overflow: "visible" }}>
                <div className="tabs">
                  {(
                    [
                      ["route", "Fahrer-GPX"],
                      ["stopps", "Stopps"],
                      ["verpflegung", "Verpflegung"],
                      ["einstellungen", "Einstellungen"],
                    ] as Array<[Tab, string]>
                  ).map(([k, l]) => (
                    <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
                      {l}
                    </button>
                  ))}
                </div>
                <div className="body">
                  {tab === "route" && <RouteTab snap={snap} reload={state.reload} />}
                  {tab === "stopps" && (
                    <>
                      <RoadbookTable snap={snap} now={now} selected={sel} onSelect={setSel} />
                      {sel && stopById(snap, sel) && (
                        <StopEditor key={sel + (stopById(snap, sel)?.version ?? 0)} snap={snap} stop={stopById(snap, sel)!} reload={state.reload} pick={pick} setPick={setPick} picked={picked} clearPicked={() => setPicked(null)} onDeleted={() => setSel(null)} />
                      )}
                      <NewStop snap={snap} reload={state.reload} onCreated={setSel} />
                    </>
                  )}
                  {tab === "verpflegung" && <FuelEditor snap={snap} reload={state.reload} />}
                  {tab === "einstellungen" && <SettingsEditor snap={snap} reload={state.reload} />}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </Gate>
  );
}

/* ============================ GPX ============================ */
function RouteTab({ snap, reload }: { snap: Snapshot; reload: () => void }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ warnings: string[]; version?: number; duplicate?: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [versions, setVersions] = useState<Array<{ id: string; version: number; originalFilename: string; createdAt: number; stats: { totalM: number; gainM: number | null }; isDemo: boolean; label: string | null }>>([]);
  const canManage = snap.me.permissions.includes("route.manage");
  const loadVersions = () => api<{ versions: typeof versions }>(`/api/p/${snap.project.id}/routes`).then((r) => setVersions(r.versions)).catch(() => {});
  useEffect(() => {
    void loadVersions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.route?.id]);
  const upload = async (f: File) => {
    setErr(null);
    setResult(null);
    if (!/\.gpx$/i.test(f.name)) return setErr("Bitte eine .gpx-Datei wählen.");
    if (f.size === 0) return setErr("Die Datei ist leer.");
    if (f.size > 30 * 1024 * 1024) return setErr("Die Datei ist grösser als 30 MB.");
    const form = new FormData();
    form.append("file", f);
    form.append("activate", snap.route ? "false" : "true");
    setBusy(true);
    try {
      const r = await api<{ warnings: string[]; version: number; duplicate: boolean }>(`/api/p/${snap.project.id}/routes`, { form });
      setResult(r);
      await loadVersions();
      reload();
    } catch (e) {
      setErr(e instanceof HttpError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const r = snap.route;
  return (
    <div className="col">
      {canManage && (
        <label
          className={`dropzone ${over ? "over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files[0];
            if (f) void upload(f);
          }}
          data-testid="gpx-drop"
        >
          <input type="file" accept=".gpx,application/gpx+xml" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} data-testid="gpx-input" />
          <b>{busy ? "Importiere …" : "Fahrer-GPX hierher ziehen oder klicken"}</b>
          <div className="small muted">Originaldatei wird unverändert gespeichert; jede neue Datei wird eine neue Version. Historische Standortdaten werden nicht umgedeutet.</div>
        </label>
      )}
      {err && <div className="alert critical">{err}</div>}
      {result && (
        <div className="alert info">
          <span>
            {result.duplicate ? "Keine neue Version (identische Datei)." : `Version ${result.version} importiert.`}
            {result.warnings.map((w) => (
              <div key={w} className="small">
                • {w}
              </div>
            ))}
          </span>
        </div>
      )}
      {r ? (
        <div className="card" data-testid="route-stats">
          <div className="spread">
            <h3 style={{ margin: 0 }}>Aktive Fahrer-GPX · Version {r.version}</h3>
            {r.isDemo && <span className="badge demo">DEMO – FIKTIV</span>}
          </div>
          <div className="small muted">
            {r.filename} {r.label ? `· ${r.label}` : ""}
          </div>
          <dl className="kv" style={{ marginTop: 8 }}>
            <dt>Gesamtstrecke (entlang GPX)</dt>
            <dd data-testid="route-total">{km(r.stats.totalM)}</dd>
            <dt>Höhenmeter ↑ / ↓</dt>
            <dd>{r.stats.gainM != null ? `${num0(r.stats.gainM)} m / ${num0(r.stats.lossM)} m` : "keine Höhendaten"}</dd>
            <dt>Höchster / tiefster Punkt</dt>
            <dd>{r.stats.maxEle != null ? `${num0(r.stats.maxEle)} m / ${num0(r.stats.minEle)} m` : "–"}</dd>
            <dt>Start</dt>
            <dd className="mono">
              {r.stats.start.lat.toFixed(5)}, {r.stats.start.lon.toFixed(5)}
            </dd>
            <dt>Ziel</dt>
            <dd className="mono">
              {r.stats.end.lat.toFixed(5)}, {r.stats.end.lon.toFixed(5)}
            </dd>
            <dt>Punkte / Segmente</dt>
            <dd>
              {num0(r.stats.pointCount)} / {r.stats.segmentCount}
            </dd>
            <dt>verbleibend</dt>
            <dd>{snap.progress ? km(snap.progress.remainingM) : km(r.stats.totalM)}</dd>
          </dl>
          {r.stats.gaps.map((g) => (
            <div key={g.atM} className="alert warn small">
              Segmentlücke bei km {(g.atM / 1000).toFixed(1)}: {meters(g.straightM)} – nicht verbunden.
            </div>
          ))}
          {r.warnings.map((w) => (
            <div key={w} className="small muted">
              • {w}
            </div>
          ))}
          <ElevationProfile snap={snap} />
        </div>
      ) : (
        <div className="alert warn">Noch keine Fahrer-GPX importiert.</div>
      )}
      <div className="card">
        <h3>Versionen</h3>
        <table className="tbl">
          <tbody>
            {versions.map((v) => (
              <tr key={v.id}>
                <td>
                  <b>v{v.version}</b> {v.originalFilename}
                  <div className="tiny muted">
                    {formatFull(v.createdAt)} · {km(v.stats.totalM)} · {v.stats.gainM != null ? `${num0(v.stats.gainM)} Hm` : "ohne Höhe"}
                  </div>
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {v.id === snap.route?.id ? (
                    <span className="badge ok">aktiv</span>
                  ) : (
                    canManage && (
                      <button
                        className="btn sm"
                        onClick={async () => {
                          if (!confirm(`Version ${v.version} aktivieren? Stopps mit Treffpunkt werden neu projiziert; abweichende Stopps gehen auf „zu prüfen“. Historische Positionen behalten ihre alte Zuordnung.`)) return;
                          await api(`/api/p/${snap.project.id}/routes/${v.id}/activate`, { body: {} });
                          reload();
                        }}
                      >
                        aktivieren
                      </button>
                    )
                  )}{" "}
                  <a className="btn sm ghost" href={`/api/p/${snap.project.id}/routes/${v.id}/original`}>
                    Original
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r && <StopCheck snap={snap} />}
    </div>
  );
}

function StopCheck({ snap }: { snap: Snapshot }) {
  return (
    <div className="card" data-testid="stop-check">
      <h3>Stopps gegen aktive GPX prüfen</h3>
      <table className="tbl">
        <tbody>
          {snap.stops.map((s) => {
            const delta = s.mSource === "pin" ? s.m / 1000 - s.plannedKm : null;
            return (
              <tr key={s.id}>
                <td>
                  <b>{s.code}</b> {s.name}
                </td>
                <td className="small">
                  {s.rider ? (
                    <>
                      km {(s.m / 1000).toFixed(1)} (Plan {s.plannedKm}) · {s.routeOffsetM != null ? `${Math.round(s.routeOffsetM)} m neben GPX` : ""}
                      {delta != null && Math.abs(delta) > 3 && <span className="badge warn">Abweichung {delta.toFixed(1)} km</span>}
                      {s.routeOffsetM != null && s.routeOffsetM > 100 && <span className="badge warn">weit neben GPX</span>}
                    </>
                  ) : (
                    <span className="muted">kein Treffpunkt – Schätzung bei Plan-km {s.plannedKm}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ElevationProfile({ snap }: { snap: Snapshot }) {
  const prof = snap.route?.profile ?? [];
  const W = 600;
  const H = 120;
  const geo = useMemo(() => {
    if (!prof.length) return null;
    const maxKm = prof[prof.length - 1][0];
    const eles = prof.map((p) => p[1]);
    const lo = Math.min(...eles) - 50;
    const hi = Math.max(...eles) + 50;
    const x = (k: number) => (k / maxKm) * W;
    const y = (e: number) => H - ((e - lo) / (hi - lo)) * (H - 14) - 2;
    const d = prof.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
    return { d, x, y, maxKm, lo, hi };
  }, [prof]);
  if (!geo) return <div className="small muted">Kein Höhenprofil (GPX ohne Höhendaten).</div>;
  const riderKm = (snap.progress?.m ?? 0) / 1000;
  return (
    <div className="profile" data-testid="elevation-profile">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <path d={`${geo.d} L${W},${H} L0,${H} Z`} fill="var(--rider-soft)" />
        <path d={geo.d} fill="none" stroke="var(--rider)" strokeWidth={1.5} />
        {snap.stops
          .filter((s) => s.active)
          .map((s) => (
            <g key={s.id}>
              <line x1={geo.x(s.m / 1000)} x2={geo.x(s.m / 1000)} y1={0} y2={H} stroke="var(--muted)" strokeDasharray="2 3" strokeWidth={0.8} />
              <text x={geo.x(s.m / 1000) + 2} y={10} fontSize={9} fill="var(--muted)">
                {s.code}
              </text>
            </g>
          ))}
        <line x1={geo.x(riderKm)} x2={geo.x(riderKm)} y1={0} y2={H} stroke="var(--rider)" strokeWidth={2} />
      </svg>
      <div className="spread tiny muted">
        <span>0 km</span>
        <span>
          {num0(geo.lo + 50)}–{num0(geo.hi - 50)} m ü. M.
        </span>
        <span>{num0(geo.maxKm)} km</span>
      </div>
    </div>
  );
}

/* ============================ Stopp-Editor ============================ */
function NewStop({ snap, reload, onCreated }: { snap: Snapshot; reload: () => void; onCreated: (id: string) => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kmv, setKm] = useState("");
  const [kind, setKind] = useState<"planned" | "optional" | "fallback">("planned");
  if (!snap.me.permissions.includes("stops.edit")) return null;
  return (
    <div className="card">
      <h3>Stopp hinzufügen</h3>
      <div className="grid2">
        <input type="text" placeholder="Code z. B. S09" value={code} onChange={(e) => setCode(e.target.value)} />
        <input type="text" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input type="number" placeholder="geplanter km" value={kmv} onChange={(e) => setKm(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="planned">geplant</option>
          <option value="optional">optional</option>
          <option value="fallback">Fallback</option>
        </select>
      </div>
      <button
        className="btn sm primary"
        style={{ marginTop: 6 }}
        disabled={!code || !name || !kmv}
        onClick={async () => {
          try {
            const r = await api<{ stop: { id: string } }>(`/api/p/${snap.project.id}/stops`, { body: { code, name, plannedKm: Number(kmv), kind } });
            setCode("");
            setName("");
            setKm("");
            reload();
            onCreated(r.stop.id);
          } catch (e) {
            alert(e instanceof Error ? e.message : String(e));
          }
        }}
      >
        hinzufügen
      </button>
    </div>
  );
}

const toLocalInput = (ms: number | null) => {
  if (!ms) return "";
  const p = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
  return p.replace(" ", "T");
};
/** "YYYY-MM-DDTHH:MM" als Zürcher Ortszeit → UTC-ms (Sommer-/Winterzeit korrekt). */
const fromLocalInput = (s: string): number | null => {
  if (!s) return null;
  const guess = Date.parse(s + ":00Z");
  for (const off of [-1, -2, 0, -3]) {
    const t = guess + off * 3600000;
    if (toLocalInput(t) === s) return t;
  }
  return guess;
};

function StopEditor({
  snap,
  stop,
  reload,
  pick,
  setPick,
  picked,
  clearPicked,
  onDeleted,
}: {
  snap: Snapshot;
  stop: StopView;
  reload: () => void;
  pick: "rider" | "parking" | null;
  setPick: (p: "rider" | "parking" | null) => void;
  picked: { kind: "rider" | "parking"; lat: number; lon: number } | null;
  clearPicked: () => void;
  onDeleted: () => void;
}) {
  const [f, setF] = useState(() => ({
    code: stop.code,
    name: stop.name,
    kind: stop.kind,
    plannedKm: stop.plannedKm,
    riderLat: stop.rider?.lat.toFixed(6) ?? "",
    riderLon: stop.rider?.lon.toFixed(6) ?? "",
    riderPrecision: stop.riderPrecision === "none" ? "approx" : stop.riderPrecision,
    parkLat: stop.parking?.lat.toFixed(6) ?? "",
    parkLon: stop.parking?.lon.toFixed(6) ?? "",
    parkingPrecision: stop.parkingPrecision === "none" ? "approx" : stop.parkingPrecision,
    footpathNote: stop.footpathNote ?? "",
    maxStopMin: stop.maxStopMin,
    accessNotes: stop.accessNotes ?? "",
    parkingRights: stop.parkingRights ?? "",
    passNotes: stop.passNotes ?? "",
    closures: stop.closures ?? "",
    fallbackStopId: stop.fallbackStopId ?? "",
    plannedRiderEta: toLocalInput(stop.plannedRiderEta),
    plannedCrewEta: toLocalInput(stop.plannedCrewEta),
    materials: stop.materials,
  }));
  const [msg, setMsg] = useState<{ level: string; text: string } | null>(null);
  const [newMat, setNewMat] = useState("");
  const edit = snap.me.permissions.includes("stops.edit");
  useEffect(() => {
    if (!picked) return;
    if (picked.kind === "rider") setF((x) => ({ ...x, riderLat: picked.lat.toFixed(6), riderLon: picked.lon.toFixed(6) }));
    else setF((x) => ({ ...x, parkLat: picked.lat.toFixed(6), parkLon: picked.lon.toFixed(6) }));
    clearPicked();
  }, [picked, clearPicked]);
  const ll = (a: string, b: string) => (a.trim() && b.trim() ? { lat: Number(a), lon: Number(b) } : null);
  const save = async () => {
    const rider = ll(f.riderLat, f.riderLon);
    const parking = ll(f.parkLat, f.parkLon);
    const patch: Record<string, unknown> = {
      code: f.code,
      name: f.name,
      kind: f.kind,
      plannedKm: Number(f.plannedKm),
      footpathNote: f.footpathNote || null,
      maxStopMin: Number(f.maxStopMin),
      accessNotes: f.accessNotes || null,
      parkingRights: f.parkingRights || null,
      passNotes: f.passNotes || null,
      closures: f.closures || null,
      fallbackStopId: f.fallbackStopId || null,
      materials: f.materials,
      plannedRiderEta: fromLocalInput(f.plannedRiderEta),
      plannedCrewEta: fromLocalInput(f.plannedCrewEta),
    };
    const same = (a: { lat: number; lon: number } | null, b: { lat: number; lon: number } | null) => (!a && !b) || (a && b && Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6);
    if (!same(rider, stop.rider)) {
      patch.rider = rider;
      patch.riderPrecision = f.riderPrecision;
    } else if (f.riderPrecision !== stop.riderPrecision && rider) patch.riderPrecision = f.riderPrecision;
    if (!same(parking, stop.parking)) {
      patch.parking = parking;
      patch.parkingPrecision = f.parkingPrecision;
    } else if (f.parkingPrecision !== stop.parkingPrecision && parking) patch.parkingPrecision = f.parkingPrecision;
    try {
      const r = await api<{ warnings: string[] }>(`/api/p/${snap.project.id}/stops/${stop.id}`, { method: "PATCH", body: { version: stop.version, patch } });
      setMsg({ level: r.warnings.length ? "warn" : "info", text: r.warnings.length ? r.warnings.join(" ") : "Gespeichert." });
      reload();
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) setMsg({ level: "critical", text: "Konflikt: Der Stopp wurde inzwischen von jemand anderem geändert. Ihre Änderungen wurden NICHT gespeichert. Ansicht neu laden und erneut ändern." });
      else setMsg({ level: "critical", text: e instanceof Error ? e.message : String(e) });
    }
  };
  const status = async (to: StopStatus) => {
    try {
      await api(`/api/p/${snap.project.id}/stops/${stop.id}/status`, { body: { to } });
      setMsg({ level: "info", text: `Status: ${STOP_STATUS_LABEL[to]}` });
      reload();
    } catch (e) {
      setMsg({ level: "critical", text: e instanceof Error ? e.message : String(e) });
    }
  };
  const cc = canConfirm(stop);
  const inp = (k: keyof typeof f, label: string, type = "text") => (
    <label className="field">
      <span>{label}</span>
      <input type={type} value={String(f[k])} disabled={!edit} onChange={(e) => setF({ ...f, [k]: e.target.value })} data-testid={`f-${k}`} />
    </label>
  );
  return (
    <div className="card col" data-testid="stop-editor">
      <div className="spread">
        <b style={{ fontSize: 16 }}>
          {stop.code} {stop.name}
        </b>
        <span className="row">
          {stop.isDemoPin && <span className="badge demo">FIKTIVE DEMO-PINS</span>}
          <span className={`badge ${stop.status === "confirmed" ? "ok" : "warn"}`}>{STOP_STATUS_LABEL[stop.status]}</span>
        </span>
      </div>
      {!cc.ok && <div className="alert warn small">Nicht bestätigbar – es fehlt: {cc.missing.join(", ")}.</div>}
      {msg && <div className={`alert ${msg.level} small`}>{msg.text}</div>}
      <div className="grid3">
        {inp("code", "Nummer")}
        {inp("name", "Name")}
        {inp("plannedKm", "geplanter Renn-km", "number")}
      </div>
      <div className="grid3">
        <label className="field">
          <span>Art</span>
          <select value={f.kind} disabled={!edit} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>
            {Object.entries(STOP_KIND_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {inp("maxStopMin", "max. Stopdauer (min)", "number")}
        <label className="field">
          <span>Nächste Fallback-Option</span>
          <select value={f.fallbackStopId} disabled={!edit} onChange={(e) => setF({ ...f, fallbackStopId: e.target.value })}>
            <option value="">– automatisch –</option>
            {snap.stops
              .filter((s) => s.id !== stop.id && s.m > stop.m)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} {s.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      <fieldset className="card tight" style={{ borderColor: "var(--rider)" }}>
        <legend className="label" style={{ color: "var(--rider)" }}>
          Fahrer-Treffpunkt (auf/nahe GPX)
        </legend>
        <div className="grid3">
          {inp("riderLat", "Breite")}
          {inp("riderLon", "Länge")}
          <label className="field">
            <span>Genauigkeit</span>
            <select value={f.riderPrecision} disabled={!edit} onChange={(e) => setF({ ...f, riderPrecision: e.target.value as typeof f.riderPrecision })} data-testid="f-riderPrecision">
              <option value="approx">{PRECISION_LABEL.approx}</option>
              <option value="verified">{PRECISION_LABEL.verified}</option>
            </select>
          </label>
        </div>
        {edit && (
          <div className="row" style={{ marginTop: 4 }}>
            <button className={`btn sm ${pick === "rider" ? "active" : ""}`} onClick={() => setPick(pick === "rider" ? null : "rider")} data-testid="pick-rider">
              Auf Karte setzen
            </button>
            <button className="btn sm ghost" onClick={() => setF({ ...f, riderLat: "", riderLon: "" })}>
              entfernen
            </button>
            {stop.routeOffsetM != null && <span className="small muted">{Math.round(stop.routeOffsetM)} m neben GPX · km {(stop.m / 1000).toFixed(1)}</span>}
          </div>
        )}
      </fieldset>
      <fieldset className="card tight" style={{ borderColor: "var(--car)" }}>
        <legend className="label" style={{ color: "var(--car)" }}>
          Parkplatz-Einfahrt (Auto-Pin, separat)
        </legend>
        <div className="grid3">
          {inp("parkLat", "Breite")}
          {inp("parkLon", "Länge")}
          <label className="field">
            <span>Genauigkeit</span>
            <select value={f.parkingPrecision} disabled={!edit} onChange={(e) => setF({ ...f, parkingPrecision: e.target.value as typeof f.parkingPrecision })} data-testid="f-parkingPrecision">
              <option value="approx">{PRECISION_LABEL.approx}</option>
              <option value="verified">{PRECISION_LABEL.verified}</option>
            </select>
          </label>
        </div>
        {edit && (
          <div className="row" style={{ marginTop: 4 }}>
            <button className={`btn sm ${pick === "parking" ? "active" : ""}`} onClick={() => setPick(pick === "parking" ? null : "parking")} data-testid="pick-parking">
              Auf Karte setzen
            </button>
            <button className="btn sm ghost" onClick={() => setF({ ...f, parkLat: "", parkLon: "" })}>
              entfernen
            </button>
          </div>
        )}
        <label className="field" style={{ marginTop: 6 }}>
          <span>Sicherer Fussweg Parkplatz → Übergabepunkt</span>
          <textarea value={f.footpathNote} disabled={!edit} onChange={(e) => setF({ ...f, footpathNote: e.target.value })} />
        </label>
      </fieldset>
      <div className="grid2">
        <label className="field">
          <span>Zufahrt</span>
          <textarea value={f.accessNotes} disabled={!edit} onChange={(e) => setF({ ...f, accessNotes: e.target.value })} />
        </label>
        <label className="field">
          <span>Parkrecht</span>
          <textarea value={f.parkingRights} disabled={!edit} onChange={(e) => setF({ ...f, parkingRights: e.target.value })} />
        </label>
        <label className="field">
          <span>Passöffnung</span>
          <textarea value={f.passNotes} disabled={!edit} onChange={(e) => setF({ ...f, passNotes: e.target.value })} />
        </label>
        <label className="field">
          <span>Sperrungen</span>
          <textarea value={f.closures} disabled={!edit} onChange={(e) => setF({ ...f, closures: e.target.value })} />
        </label>
      </div>
      <div className="grid2">
        {inp("plannedRiderEta", "geplante Fahrer-ETA", "datetime-local")}
        {inp("plannedCrewEta", "geplante Crew-ETA", "datetime-local")}
      </div>
      <div className="small muted">
        Ist-Werte: Crew an {formatClock(stop.crewArrivedAt)} · Fahrer an {formatClock(stop.riderArrivedAt)} · ab {formatClock(stop.riderDepartedAt)} · aktuelle Fahrer-ETA {stop.riderEta ? formatClock(stop.riderEta.mid) : "–"}
      </div>
      <div>
        <div className="label">Material & Aufgaben</div>
        {f.materials.map((m, i) => (
          <div key={i} className="spread small">
            <label className="check">
              <input type="checkbox" checked={m.done} disabled={!edit} onChange={() => setF({ ...f, materials: f.materials.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })} />
              {m.label}
            </label>
            {edit && (
              <button className="btn sm ghost" onClick={() => setF({ ...f, materials: f.materials.filter((_, j) => j !== i) })}>
                ✕
              </button>
            )}
          </div>
        ))}
        {edit && (
          <div className="row">
            <input type="text" placeholder="z. B. Regenjacke, Ersatz-AXS-Akku" value={newMat} onChange={(e) => setNewMat(e.target.value)} />
            <button
              className="btn sm"
              onClick={() => {
                if (!newMat.trim()) return;
                setF({ ...f, materials: [...f.materials, { label: newMat.trim(), done: false }] });
                setNewMat("");
              }}
            >
              +
            </button>
          </div>
        )}
      </div>
      {edit && (
        <div className="row wrap">
          <button className="btn primary" onClick={save} data-testid="stop-save">
            Speichern
          </button>
          <button className="btn" onClick={() => status("confirmed")} disabled={!cc.ok || stop.status === "confirmed"} data-testid="stop-confirm">
            Bestätigen
          </button>
          <button className="btn" onClick={() => status("review")} disabled={stop.status === "review"}>
            zu prüfen
          </button>
          <button className="btn" onClick={() => status("skipped")} disabled={stop.status === "skipped"}>
            auslassen
          </button>
          <button className="btn" onClick={() => status("done")} disabled={stop.status !== "confirmed"}>
            erledigt
          </button>
          <button
            className="btn"
            onClick={async () => {
              await api(`/api/p/${snap.project.id}/stops/${stop.id}`, { method: "PATCH", body: { version: stop.version, patch: { active: !stop.active } } }).catch((e) => alert(e.message));
              reload();
            }}
          >
            {stop.active ? "deaktivieren" : "aktivieren"}
          </button>
          <button className="btn sm" onClick={async () => { await api(`/api/p/${snap.project.id}/stops/${stop.id}/reorder`, { body: { dir: -1 } }); reload(); }}>
            ↑
          </button>
          <button className="btn sm" onClick={async () => { await api(`/api/p/${snap.project.id}/stops/${stop.id}/reorder`, { body: { dir: 1 } }); reload(); }}>
            ↓
          </button>
          <button
            className="btn sm danger"
            onClick={async () => {
              if (!confirm(`${stop.code} löschen?`)) return;
              await api(`/api/p/${snap.project.id}/stops/${stop.id}`, { method: "DELETE" });
              onDeleted();
              reload();
            }}
          >
            löschen
          </button>
        </div>
      )}
      <div className="tiny muted">Pins nur als „vor Ort geprüft“ markieren, wenn Einfahrt, Parkrecht und Fussweg tatsächlich vor Ort kontrolliert wurden.</div>
    </div>
  );
}

/* ============================ Verpflegung ============================ */
function FuelEditor({ snap, reload }: { snap: Snapshot; reload: () => void }) {
  const f = snap.fuel;
  const [targets, setTargets] = useState(snap.project.settings.fuel);
  const [prods, setProds] = useState(f?.products ?? []);
  const [inv, setInv] = useState<Record<string, number>>(Object.fromEntries((f?.inventory ?? []).map((i) => [i.productId, i.initial])));
  if (!f) return null;
  const edit = snap.me.permissions.includes("stops.edit");
  const T = (k: keyof typeof targets, label: string) => (
    <label className="field">
      <span>{label}</span>
      <input type="number" value={targets[k]} disabled={!edit} onChange={(e) => setTargets({ ...targets, [k]: Number(e.target.value) })} />
    </label>
  );
  return (
    <div className="col">
      <div className="card col">
        <h3>Richtwerte (Ausgangswerte, editierbar)</h3>
        <div className="alert info small">Planungswerte, keine medizinische Empfehlung. Ca. 80–90 g KH/h je nach Training und Verträglichkeit; Flüssigkeit und Natrium individuell nach Temperatur und Bedarf.</div>
        <div className="grid3">
          {T("carbsPerH", "KH g/h")}
          {T("fluidMlPerHMin", "Flüssigkeit min ml/h")}
          {T("fluidMlPerHMax", "Flüssigkeit max ml/h")}
          {T("sodiumMgPerL", "Natrium mg/l")}
          {T("bottleMl", "Flasche ml")}
          {T("drinkCarbsPerBottleG", "Drink-Mix g/Flasche")}
          {T("tabletsPerBottle", "PH 1000 je Flasche")}
          {T("maxBottlesOnBike", "Flaschen am Rad")}
          {T("reserveSmallUnits", "Reserve 30-g-Einheiten")}
        </div>
        {edit && (
          <button
            className="btn sm primary"
            onClick={async () => {
              await api(`/api/p/${snap.project.id}/fuel`, { method: "PATCH", body: { plan: { stopId: null, targets } } });
              reload();
            }}
          >
            Richtwerte speichern
          </button>
        )}
      </div>
      <div className="card">
        <h3>Produkte & Anfangsbestand im Auto</h3>
        <table className="tbl">
          <thead>
            <tr>
              <th>Produkt</th>
              <th>KH g</th>
              <th>Na mg</th>
              <th>ml</th>
              <th>Bestand</th>
            </tr>
          </thead>
          <tbody>
            {prods.map((p, i) => (
              <tr key={p.id}>
                <td>
                  <input type="text" value={p.name} disabled={!edit} onChange={(e) => setProds(prods.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                </td>
                <td>
                  <input type="number" value={p.carbsG} disabled={!edit} style={{ width: 64 }} onChange={(e) => setProds(prods.map((x, j) => (j === i ? { ...x, carbsG: Number(e.target.value) } : x)))} />
                </td>
                <td>
                  <input type="number" value={p.sodiumMg} disabled={!edit} style={{ width: 64 }} onChange={(e) => setProds(prods.map((x, j) => (j === i ? { ...x, sodiumMg: Number(e.target.value) } : x)))} />
                </td>
                <td>
                  <input type="number" value={p.fluidMl} disabled={!edit} style={{ width: 64 }} onChange={(e) => setProds(prods.map((x, j) => (j === i ? { ...x, fluidMl: Number(e.target.value) } : x)))} />
                </td>
                <td>
                  <input type="number" value={inv[p.id] ?? 0} disabled={!edit} style={{ width: 60 }} onChange={(e) => setInv({ ...inv, [p.id]: Number(e.target.value) })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {edit && (
          <div className="row" style={{ marginTop: 6 }}>
            <button
              className="btn sm"
              onClick={() => setProds([...prods, { id: "", name: "Eigenes Produkt", kind: "food", carbsG: 0, sodiumMg: 0, fluidMl: 0, unit: "Stk" }])}
            >
              + eigenes Produkt
            </button>
            <button
              className="btn sm primary"
              onClick={async () => {
                await api(`/api/p/${snap.project.id}/fuel`, {
                  method: "PATCH",
                  body: {
                    products: prods.map((p) => ({ ...(p.id ? { id: p.id } : {}), name: p.name, kind: p.kind as "gel", carbsG: p.carbsG, sodiumMg: p.sodiumMg, fluidMl: p.fluidMl, unit: p.unit })),
                    inventory: prods.filter((p) => p.id).map((p) => ({ productId: p.id, initialQty: inv[p.id] ?? 0 })),
                  },
                });
                reload();
              }}
            >
              speichern
            </button>
          </div>
        )}
        <div className="tiny muted" style={{ marginTop: 6 }}>Carb Only Drink Mix: Kohlenhydrate pro Flasche nach tatsächlicher Dosierung eintragen.</div>
      </div>
    </div>
  );
}

/* ============================ Einstellungen ============================ */
function SettingsEditor({ snap, reload }: { snap: Snapshot; reload: () => void }) {
  const s = snap.project.settings;
  const [v, setV] = useState({
    delayed: s.thresholds.delayedAfterS,
    offline: s.thresholds.offlineAfterS,
    prepMin: s.prepMin,
    okBufferMin: s.okBufferMin,
    longGapKm: s.longGapKm,
    flat: s.rider.flatSpeedKmh,
    vam: s.rider.vamMPerH,
    desc: s.rider.descentMaxKmh,
    fatigue: s.rider.fatiguePctPerHour,
    borderKm: s.borderKm ?? "",
    backupName: s.backupContact?.name ?? "",
    backupPhone: s.backupContact?.phone ?? "",
    notes: s.emergencyNotes,
    targetH: snap.project.targetDurationS / 3600,
    start: toLocalInput(snap.project.plannedStartAt),
  });
  const edit = snap.me.permissions.includes("route.manage");
  const N = (k: keyof typeof v, label: string) => (
    <label className="field">
      <span>{label}</span>
      <input type="number" value={String(v[k])} disabled={!edit} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </label>
  );
  return (
    <div className="card col">
      <h3>Schwellen & Modell</h3>
      <div className="grid3">
        {N("delayed", "„verzögert“ nach s")}
        {N("offline", "„offline“ nach s")}
        {N("prepMin", "Parkieren/Vorbereiten min")}
        {N("okBufferMin", "„voraus“ ab Puffer min")}
        {N("longGapKm", "langer Abschnitt ab km")}
        {N("targetH", "Zeitziel h")}
        {N("flat", "Fahrer flach km/h")}
        {N("vam", "Fahrer VAM m/h")}
        {N("desc", "Abfahrt max km/h")}
        {N("fatigue", "Ermüdung %/h")}
        {N("borderKm", "Grenze CH→FR bei km")}
        <label className="field">
          <span>geplanter Start</span>
          <input type="datetime-local" value={v.start} disabled={!edit} onChange={(e) => setV({ ...v, start: e.target.value })} />
        </label>
      </div>
      <h3>Notfall</h3>
      <div className="grid2">
        <label className="field">
          <span>Backup-Kontakt Name</span>
          <input type="text" value={v.backupName} disabled={!edit} onChange={(e) => setV({ ...v, backupName: e.target.value })} />
        </label>
        <label className="field">
          <span>Backup-Kontakt Telefon</span>
          <input type="text" value={v.backupPhone} disabled={!edit} onChange={(e) => setV({ ...v, backupPhone: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span>Vereinbarungen (z. B. Verhalten bei Funkloch)</span>
        <textarea value={v.notes} disabled={!edit} onChange={(e) => setV({ ...v, notes: e.target.value })} />
      </label>
      {edit && (
        <button
          className="btn primary"
          onClick={async () => {
            await api(`/api/p/${snap.project.id}/settings`, {
              method: "PATCH",
              body: {
                settings: {
                  thresholds: { delayedAfterS: Number(v.delayed), offlineAfterS: Number(v.offline) },
                  prepMin: Number(v.prepMin),
                  okBufferMin: Number(v.okBufferMin),
                  longGapKm: Number(v.longGapKm),
                  rider: { ...s.rider, flatSpeedKmh: Number(v.flat), vamMPerH: Number(v.vam), descentMaxKmh: Number(v.desc), fatiguePctPerHour: Number(v.fatigue) },
                  borderKm: v.borderKm === "" ? null : Number(v.borderKm),
                  backupContact: v.backupName && v.backupPhone ? { name: v.backupName, phone: v.backupPhone } : null,
                  emergencyNotes: v.notes,
                },
                targetDurationS: Math.round(Number(v.targetH) * 3600),
                plannedStartAt: fromLocalInput(v.start),
              },
            });
            reload();
          }}
        >
          Einstellungen speichern
        </button>
      )}
    </div>
  );
}
