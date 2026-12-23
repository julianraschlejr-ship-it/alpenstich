"use client";
import { use, useEffect, useState } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { Readiness } from "@/components/Readiness";
import { toast } from "@/lib/client/toast";
import { Gate, TopBar } from "@/components/Shell";
import { api } from "@/lib/client/api";
import type { Snapshot } from "@/lib/core/snapshot";
import { ROLE_LABEL, type Role } from "@/lib/core/permissions";
import { formatFull, km } from "@/lib/core/time";
import { MATCH_STATE_LABEL } from "@/lib/core/progress";

interface Dev {
  id: string;
  role: "rider" | "vehicle";
  label: string;
  personName: string | null;
  userId: string | null;
  source: string;
  ingestUsername: string | null;
  tokenHint: string | null;
  trackingEnabled: boolean;
  revokedAt: number | null;
}

export default function AdminPage({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const state = useSnapshot(pid);
  const { snap } = state;
  const now = useNow(snap, state.fetchedAt);
  return (
    <Gate state={state}>
      {snap && (
        <>
          <TopBar snap={snap} now={now} state={state} />
          <div className="page">
            <h1>Verwaltung · {snap.project.name}</h1>
            <Readiness snap={snap} now={now} always />
            <div className="split">
              <div className="col">
                <Devices snap={snap} />
                <Progress snap={snap} reload={state.reload} />
              </div>
              <div className="col">
                <Members snap={snap} />
                <Privacy snap={snap} />
                <Audit snap={snap} />
              </div>
            </div>
          </div>
        </>
      )}
    </Gate>
  );
}

function Devices({ snap }: { snap: Snapshot }) {
  const [devs, setDevs] = useState<Dev[]>([]);
  const [members, setMembers] = useState<Array<{ id: string; display_name: string; role: Role }>>([]);
  const [secret, setSecret] = useState<{ token: string; ingestUsername: string; label: string } | null>(null);
  const [form, setForm] = useState({ role: "rider" as "rider" | "vehicle", label: "", personName: "", source: "owntracks" as "owntracks" | "traccar" | "browser", userId: "" });
  const manage = snap.me.permissions.includes("devices.manage");
  const load = () => api<{ devices: Dev[] }>(`/api/p/${snap.project.id}/devices`).then((r) => setDevs(r.devices)).catch(() => {});
  useEffect(() => {
    void load();
    if (snap.me.permissions.includes("members.manage")) api<{ members: typeof members }>(`/api/p/${snap.project.id}/members`).then((r) => setMembers(r.members)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const patch = async (id: string, body: unknown) => {
    const r = await api<{ token?: string; ingestUsername?: string }>(`/api/p/${snap.project.id}/devices/${id}`, { method: "PATCH", body });
    if (r.token) setSecret({ token: r.token, ingestUsername: r.ingestUsername!, label: devs.find((d) => d.id === id)?.label ?? "" });
    void load();
  };
  return (
    <div className="card col" data-testid="devices">
      <h3>Tracking-Geräte</h3>
      <div className="alert info small">
        Am einfachsten: <b>Alpenstich-App</b> auf dem Handy öffnen → Fahrer bzw. Fahrzeug → „Standort senden einschalten“ – das Gerät erscheint dann hier von selbst.
        Alternativ <b>OwnTracks</b> oder <b>Traccar Client</b> mit einem Zugang von hier. Browser-Freigabe nur für kurze Tests.
      </div>
      <table className="tbl">
        <tbody>
          {devs.map((d) => (
            <tr key={d.id} className={d.revokedAt ? "dim" : ""}>
              <td>
                <b style={{ color: d.role === "rider" ? "var(--rider)" : "var(--car)" }}>{d.role === "rider" ? "Fahrer" : "Auto"}</b> · {d.label}
                <div className="tiny muted">
                  {d.source} {d.ingestUsername ? `· Benutzer ${d.ingestUsername}` : ""} {d.tokenHint ? `· Token …${d.tokenHint}` : ""} {d.revokedAt ? "· WIDERRUFEN" : ""}
                </div>
              </td>
              <td style={{ whiteSpace: "nowrap" }}>
                {!d.revokedAt && (
                  <>
                    <button className={`btn sm ${d.trackingEnabled ? "" : "danger"}`} onClick={() => patch(d.id, { trackingEnabled: !d.trackingEnabled })}>
                      {d.trackingEnabled ? "Tracking stoppen" : "Tracking starten"}
                    </button>{" "}
                    {manage && d.source !== "simulation" && (
                      <>
                        <button className="btn sm" onClick={() => confirm("Neues Token erzeugen? Das alte wird ungültig.") && patch(d.id, { rotate: true })}>
                          Token neu
                        </button>{" "}
                        <button className="btn sm danger" onClick={() => confirm("Gerät widerrufen?") && patch(d.id, { revoke: true })}>
                          widerrufen
                        </button>
                      </>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {secret && (
        <div className="card" style={{ borderColor: "var(--warn)" }} data-testid="device-secret">
          <b>Zugangsdaten „{secret.label}“ – nur jetzt sichtbar!</b>
          <div className="small">Das Token wird nur gehasht gespeichert und kann nicht erneut angezeigt werden.</div>
          <dl className="kv small" style={{ marginTop: 6 }}>
            <dt>OwnTracks Modus</dt>
            <dd>HTTP</dd>
            <dt>URL</dt>
            <dd className="mono">{origin}/api/ingest/owntracks</dd>
            <dt>Benutzer (UserID)</dt>
            <dd className="mono">{secret.ingestUsername}</dd>
            <dt>Passwort</dt>
            <dd className="mono">{secret.token}</dd>
            <dt>Traccar Client URL</dt>
            <dd className="mono" style={{ wordBreak: "break-all" }}>
              {origin}/api/ingest/osmand/{secret.token}
            </dd>
          </dl>
          <button className="btn sm" onClick={() => setSecret(null)}>
            ausgeblendet – ich habe es übertragen
          </button>
        </div>
      )}
      {manage && !snap.project.isDemo && (
        <div className="col">
          <div className="label">Gerät hinzufügen</div>
          <div className="grid2">
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "rider" })}>
              <option value="rider">Fahrer</option>
              <option value="vehicle">Begleitauto</option>
            </select>
            <select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value as "owntracks" })}>
              <option value="owntracks">OwnTracks (empfohlen)</option>
              <option value="traccar">Traccar Client</option>
              <option value="browser">Browser (nur Test)</option>
            </select>
            <input type="text" placeholder="Bezeichnung z. B. iPhone Fahrer" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
            <input type="text" placeholder="Person" value={form.personName} onChange={(e) => setForm({ ...form, personName: e.target.value })} />
            <select value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>
              <option value="">– Benutzer (für Browser-Freigabe) –</option>
              {members
                .filter((m) => m.role !== "guest")
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name} ({ROLE_LABEL[m.role]})
                  </option>
                ))}
            </select>
          </div>
          <button
            className="btn sm primary"
            disabled={!form.label}
            onClick={async () => {
              const r = await api<{ token: string; ingestUsername: string }>(`/api/p/${snap.project.id}/devices`, { body: { ...form, personName: form.personName || null, userId: form.userId || null } });
              setSecret({ ...r, label: form.label });
              setForm({ ...form, label: "", personName: "" });
              void load();
            }}
          >
            Gerät anlegen
          </button>
        </div>
      )}
    </div>
  );
}

function Progress({ snap, reload }: { snap: Snapshot; reload: () => void }) {
  const [v, setV] = useState("");
  const [note, setNote] = useState("");
  if (!snap.me.permissions.includes("progress.override")) return null;
  const p = snap.progress;
  const set = async (m: number) => {
    await api(`/api/p/${snap.project.id}/progress`, { body: { m, note: note || undefined } });
    reload();
  };
  return (
    <div className="card col" data-testid="progress-override">
      <h3>Streckenfortschritt manuell korrigieren</h3>
      <div className="small">
        Aktuell: {p ? `${km(p.m)} · ${MATCH_STATE_LABEL[p.state]}` : "kein Fortschritt"} {p?.offTrackM != null ? `· ${Math.round(p.offTrackM)} m neben GPX` : ""}
      </div>
      {p?.state === "resync" && p.suggestedM != null && (
        <button className="btn sm primary" onClick={() => set(p.suggestedM!)}>
          Vorschlag übernehmen: km {(p.suggestedM / 1000).toFixed(1)}
        </button>
      )}
      <div className="row">
        <input type="number" placeholder="Renn-km" value={v} onChange={(e) => setV(e.target.value)} style={{ width: 110 }} />
        <input type="text" placeholder="Grund (wird protokolliert)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn sm" disabled={!v} onClick={() => set(Number(v) * 1000)}>
          setzen
        </button>
      </div>
    </div>
  );
}

function Members({ snap }: { snap: Snapshot }) {
  const [list, setList] = useState<{ members: Array<{ id: string; email: string; display_name: string; role: Role; phone: string | null; revoked_at: string | null; expires_at: string | null; is_guest: boolean }>; guestLinks: Array<{ id: string; label: string; expires_at: string; revoked_at: string | null }> } | null>(null);
  const [f, setF] = useState({ email: "", displayName: "", role: "navigator" as Role, password: "", phone: "" });
  const [guest, setGuest] = useState<{ label: string; hours: number }>({ label: "Familie & Freunde", hours: 36 });
  const [guestUrl, setGuestUrl] = useState<string | null>(null);
  const load = () => api<typeof list>(`/api/p/${snap.project.id}/members`).then(setList).catch(() => {});
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!snap.me.permissions.includes("members.manage")) return null;
  return (
    <div className="card col">
      <h3>Personen & Freigaben</h3>
      <table className="tbl">
        <tbody>
          {list?.members.map((m) => (
            <tr key={m.id} className={m.revoked_at ? "dim" : ""}>
              <td>
                {m.display_name} <span className="tiny muted">{m.is_guest ? "Gast" : m.email}</span>
                <div className="tiny muted">
                  {ROLE_LABEL[m.role]} {m.phone ? `· ${m.phone}` : ""} {m.expires_at ? `· bis ${formatFull(Date.parse(m.expires_at))}` : ""} {m.revoked_at ? "· entzogen" : ""}
                </div>
              </td>
              <td>
                {!m.revoked_at && m.id !== snap.me.id && (
                  <button className="btn sm danger" onClick={async () => { if (confirm("Zugang entziehen?")) { await api(`/api/p/${snap.project.id}/members/${m.id}`, { method: "DELETE" }); void load(); } }}>
                    entziehen
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!snap.project.isDemo && (
        <>
          <div className="label">Person einladen (Zugang mit Startpasswort)</div>
          <div className="grid2">
            <input type="email" placeholder="E-Mail" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            <input type="text" placeholder="Name" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
            <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
              {(["admin", "navigator", "crew_driver", "rider"] as Role[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
            <input type="text" placeholder="Telefon (Notfallliste)" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            <input type="password" placeholder="Startpasswort (≥ 10 Zeichen)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </div>
          <button
            className="btn sm primary"
            disabled={!f.email || f.password.length < 10}
            onClick={async () => {
              try {
                await api(`/api/p/${snap.project.id}/members`, { body: { ...f, phone: f.phone || null } });
                setF({ email: "", displayName: "", role: "navigator", password: "", phone: "" });
                void load();
              } catch (e) {
                alert(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            einladen
          </button>
        </>
      )}
      <div className="label">Zuschauer-Link (ohne Konto, nur ansehen)</div>
      <div className="small muted">
        Zeigt Karte, Fortschritt, Ankunftszeiten und den Fahrer-Standort – aber kein Begleitauto, keine Treffpunkte, Nachrichten oder Notfalldaten. Zuschauer können nichts verändern. Läuft automatisch ab und lässt sich jederzeit widerrufen.
      </div>
      <div className="row">
        <input type="text" value={guest.label} onChange={(e) => setGuest({ ...guest, label: e.target.value })} />
        <input type="number" value={guest.hours} min={1} max={72} style={{ width: 80 }} onChange={(e) => setGuest({ ...guest, hours: Number(e.target.value) })} />
        <span className="small muted">h</span>
        <button
          className="btn sm"
          onClick={async () => {
            const r = await api<{ token: string }>(`/api/p/${snap.project.id}/guest-links`, { body: guest });
            setGuestUrl(`${location.origin}/api/guest/${r.token}`);
            void load();
          }}
        >
          erzeugen
        </button>
      </div>
      {guestUrl && (
        <div className="alert warn small col">
          <span>
            Nur jetzt sichtbar – der Link zeigt den Live-Standort des Fahrers. Nur an Personen weitergeben, denen ihr vertraut.
          </span>
          <span className="mono" style={{ wordBreak: "break-all" }}>{guestUrl}</span>
          <div className="row">
            <button className="btn sm" onClick={() => navigator.clipboard?.writeText(guestUrl).then(() => toast("Link kopiert"), () => toast("Kopieren nicht möglich", "warn"))}>
              Kopieren
            </button>
            {typeof navigator !== "undefined" && "share" in navigator && (
              <button className="btn sm" onClick={() => navigator.share({ title: "Alpenstich live", text: "Verfolge die Fahrt Martina → Genève live:", url: guestUrl }).catch(() => {})}>
                Teilen …
              </button>
            )}
          </div>
        </div>
      )}
      {list?.guestLinks.map((g) => (
        <div key={g.id} className="spread small">
          <span>
            {g.label} · bis {formatFull(Date.parse(g.expires_at))} {g.revoked_at ? "· widerrufen" : ""}
          </span>
          {!g.revoked_at && (
            <button className="btn sm danger" onClick={async () => { await api(`/api/p/${snap.project.id}/guest-links/${g.id}`, { method: "DELETE" }); void load(); }}>
              widerrufen
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Privacy({ snap }: { snap: Snapshot }) {
  const perms = new Set(snap.me.permissions);
  return (
    <div className="card col">
      <h3>Datenschutz · Export & Löschung</h3>
      <div className="small muted">
        Gespeichert werden: Standortmeldungen (Koordinaten, Geräte- und Empfangszeit, Genauigkeit, Tempo, Richtung, Akku), Nachrichten, Stopps, Übergaben, Protokoll. Sichtbar nur für Projektmitglieder; Gäste sehen nur die Live-Karte.
      </div>
      <div className="row wrap">
        {perms.has("data.export") && (
          <a className="btn sm" href={`/api/p/${snap.project.id}/export`}>
            Alles exportieren (JSON)
          </a>
        )}
        {perms.has("data.delete") && (
          <button
            className="btn sm danger"
            onClick={async () => {
              if (!confirm("Gesamte Standorthistorie unwiderruflich löschen?")) return;
              const r = await api<{ deleted: number }>(`/api/p/${snap.project.id}/history`, { method: "DELETE" });
              alert(`${r.deleted} Standortmeldungen gelöscht.`);
            }}
          >
            Standorthistorie löschen
          </button>
        )}
        {perms.has("data.delete") && !snap.project.isDemo && (
          <button
            className="btn sm danger solid"
            onClick={async () => {
              const n = prompt(`Projekt inkl. aller Daten löschen. Zur Bestätigung Projektnamen eingeben: ${snap.project.name}`);
              if (!n) return;
              await api(`/api/p/${snap.project.id}/project`, { method: "DELETE", body: { confirm: n } }).then(() => (location.href = "/")).catch((e) => alert(e.message));
            }}
          >
            Projekt löschen
          </button>
        )}
      </div>
    </div>
  );
}

function Audit({ snap }: { snap: Snapshot }) {
  return (
    <div className="card">
      <h3>Protokoll (letzte Aktionen)</h3>
      <table className="tbl small">
        <tbody>
          {snap.audit.map((a, i) => (
            <tr key={i}>
              <td className="num" style={{ whiteSpace: "nowrap" }}>
                {formatFull(a.at)}
              </td>
              <td>
                <b>{a.action}</b> · {a.actor ?? "System"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
