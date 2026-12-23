"use client";
import { useEffect, useState } from "react";
import type { Snapshot } from "@/lib/core/snapshot";
import { api } from "@/lib/client/api";
import { formatAge, formatClock } from "@/lib/core/time";
import { nativePlatform, openLocationSettings, readCfg, resetNative, startNative, stopNative, subscribeNative, type NativeStatus } from "@/lib/client/native";

/** Hintergrund-Standort direkt aus der Alpenstich-App (ersetzt OwnTracks auf diesem Handy). */
export function NativeTracking({ snap, role }: { snap: Snapshot; role: "rider" | "vehicle" }) {
  const [st, setSt] = useState<NativeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cfg, setCfg] = useState(readCfg);
  useEffect(() => subscribeNative(setSt), []);
  const mine = cfg && cfg.pid === snap.project.id && cfg.role === role;
  const on = !!(mine && cfg.on && st?.running);
  const other = cfg && cfg.on && !mine;
  const pid = snap.project.id;

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      await startNative(pid, role, async () => {
        const r = await api<{ deviceId: string; username: string; token: string; role: "rider" | "vehicle" }>(`/api/p/${pid}/devices/app`, {
          body: { role, platform: nativePlatform() === "ios" ? "ios" : "android" },
        });
        return r;
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setCfg(readCfg());
      setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    await stopNative();
    setCfg(readCfg());
    setBusy(false);
  };

  return (
    <div className="card col" data-testid="native-tracking">
      <div className="spread">
        <b>{role === "rider" ? "Fahrer-Standort senden (App)" : "Auto-Standort senden (App)"}</b>
        <span className={`badge ${on ? "ok" : "warn"}`}>{on ? "SENDET" : "AUS"}</span>
      </div>
      <div className="small muted">
        Läuft auch bei gesperrtem Bildschirm. Beim ersten Einschalten Standort auf <b>„Immer erlauben“</b> stellen. Android zeigt dabei eine feste Benachrichtigung –
        die muss bleiben. Funkloch: Positionen werden gespeichert und später nachgeliefert.
      </div>
      {other && <div className="alert warn small">Dieses Handy sendet bereits als {cfg!.role === "rider" ? "Fahrer" : "Auto"}. Zuerst dort ausschalten.</div>}
      <button className={`btn ${on ? "danger" : "primary"}`} disabled={busy || !!other} onClick={() => void (on ? stop() : start())}>
        {busy ? "…" : on ? "Senden beenden" : "Standort senden einschalten"}
      </button>
      {st && on && (
        <div className="small">
          GPS: {st.lastFixAt ? `${formatClock(st.lastFixAt, true)} (${formatAge(st.lastFixAt, Date.now())})` : "wartet auf erste Position …"}
          <br />
          Gesendet: {st.lastSentAt ? `${formatClock(st.lastSentAt, true)} (${formatAge(st.lastSentAt, Date.now())})` : "noch nichts"}
          {st.queued > 0 && <> · <span className="badge warn">{st.queued} im Puffer</span></>}
        </div>
      )}
      {(err || st?.error) && <div className="alert warn small">{err ?? st?.error}</div>}
      <div className="row wrap">
        <button className="btn sm" onClick={() => void openLocationSettings()}>
          Standort-Einstellungen öffnen
        </button>
        {mine && (
          <button
            className="btn sm"
            onClick={async () => {
              if (!confirm("Verbindung dieses Handys zurücksetzen? Beim nächsten Einschalten wird ein neuer Zugang erstellt.")) return;
              await resetNative();
              setCfg(readCfg());
            }}
          >
            Neu verbinden
          </button>
        )}
      </div>
      <div className="small muted">Ein OwnTracks auf diesem Handy danach ausschalten, sonst sendet es doppelt.</div>
    </div>
  );
}
