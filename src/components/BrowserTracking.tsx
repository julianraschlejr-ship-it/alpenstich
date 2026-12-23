"use client";
import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "@/lib/core/snapshot";
import { api } from "@/lib/client/api";
import { formatAge, formatClock } from "@/lib/core/time";
import { isNative } from "@/lib/client/native";
import { NativeTracking } from "./NativeTracking";

interface Dev {
  id: string;
  role: "rider" | "vehicle";
  label: string;
  source: string;
  trackingEnabled: boolean;
  userId: string | null;
}

/**
 * Browserbasierte Standortfreigabe. NUR BEI AKTIVER APP/BROWSER ZUVERLÄSSIG:
 * Sobald der Bildschirm sperrt oder der Tab im Hintergrund ist, stoppen Browser die Ortung.
 * Für die 20-h-Fahrt: OwnTracks/Traccar auf dem Handy verwenden.
 */
export function BrowserTracking({ snap, role }: { snap: Snapshot; role: "rider" | "vehicle" }) {
  const [native, setNative] = useState(false);
  useEffect(() => setNative(isNative()), []);
  if (native) return <NativeTracking snap={snap} role={role} />;
  return <WebTracking snap={snap} role={role} />;
}

function WebTracking({ snap, role }: { snap: Snapshot; role: "rider" | "vehicle" }) {
  const [devs, setDevs] = useState<Dev[]>([]);
  const [on, setOn] = useState(false);
  const [last, setLast] = useState<{ at: number; ok: boolean; msg: string } | null>(null);
  const watch = useRef<number | null>(null);
  const wake = useRef<{ release: () => Promise<void> } | null>(null);
  useEffect(() => {
    if (snap.me.role === "guest") return;
    api<{ devices: Dev[] }>(`/api/p/${snap.project.id}/devices`).then((r) => setDevs(r.devices)).catch(() => {});
  }, [snap.project.id, snap.me.role]);
  const mine = devs.find((d) => d.role === role && d.userId === snap.me.id);
  useEffect(() => () => stop(), []);
  function stop() {
    if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    wake.current?.release().catch(() => {});
    wake.current = null;
    setOn(false);
  }
  async function start() {
    if (!mine) return;
    if (!("geolocation" in navigator)) return setLast({ at: Date.now(), ok: false, msg: "Geolocation nicht verfügbar" });
    try {
      wake.current = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen") ?? null;
    } catch {}
    let lastSent = 0;
    watch.current = navigator.geolocation.watchPosition(
      async (pos) => {
        if (Date.now() - lastSent < 10000) return;
        lastSent = Date.now();
        try {
          const batt = await (navigator as unknown as { getBattery?: () => Promise<{ level: number }> }).getBattery?.().catch(() => null);
          const r = await api<{ accepted: boolean; flags: string[] }>(`/api/p/${snap.project.id}/browser-location`, {
            body: {
              deviceId: mine.id,
              lat: pos.coords.latitude,
              lon: pos.coords.longitude,
              deviceTime: pos.timestamp,
              accuracyM: pos.coords.accuracy ?? null,
              speedMps: pos.coords.speed ?? null,
              headingDeg: pos.coords.heading ?? null,
              altitudeM: pos.coords.altitude ?? null,
              batteryPct: batt ? Math.round(batt.level * 100) : null,
            },
          });
          setLast({ at: Date.now(), ok: r.accepted, msg: r.accepted ? "gesendet" : `verworfen (${r.flags.join(", ")})` });
        } catch (e) {
          setLast({ at: Date.now(), ok: false, msg: e instanceof Error ? e.message : "Fehler" });
        }
      },
      (err) => setLast({ at: Date.now(), ok: false, msg: err.message }),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
    );
    setOn(true);
  }
  if (snap.project.isDemo) return <div className="small muted">Standortfreigabe: im Demo-Projekt werden nur simulierte Positionen verwendet.</div>;
  if (!mine) return <div className="small muted">Kein Browser-Gerät für Sie hinterlegt (Verwaltung → Geräte). Für die Fahrt: OwnTracks/Traccar.</div>;
  return (
    <div className="card col">
      <div className="spread">
        <b>Browser-Standort teilen</b>
        <span className="badge warn">Nur bei aktiver App/Browser zuverlässig</span>
      </div>
      <div className="small muted">Bei gesperrtem Bildschirm oder Hintergrund-Tab stoppt die Übertragung. Für die lange Fahrt den nativen Sender (OwnTracks) verwenden.</div>
      <button className={`btn ${on ? "danger" : "primary"}`} onClick={() => (on ? stop() : void start())}>
        {on ? "Teilen beenden" : "Standort jetzt teilen"}
      </button>
      {last && (
        <div className={`small ${last.ok ? "" : "muted"}`}>
          Letzte Übertragung {formatClock(last.at, true)} ({formatAge(last.at, Date.now())}): {last.msg}
        </div>
      )}
    </div>
  );
}
