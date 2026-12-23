"use client";
import dynamic from "next/dynamic";
import { use, useState } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { Gate, Logo } from "@/components/Shell";
import type { FollowMode } from "@/components/RaceMap";
import type { Snapshot } from "@/lib/core/snapshot";
import { liveStatus } from "@/lib/core/tracking";
import { formatAge, formatClock, formatDuration, formatEta, km } from "@/lib/core/time";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false });

/**
 * Zuschaueransicht (über Gast-Link, ohne Konto). Nur lesen: keine Knöpfe, die etwas verändern.
 * Der Server liefert Gästen ohnehin nur den Fahrer-Fortschritt (kein Auto, keine Treffpunkte, keine Nachrichten),
 * und jede schreibende Anfrage wird für die Rolle "guest" abgelehnt.
 */
export default function SpectatorView({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const state = useSnapshot(pid);
  const { snap } = state;
  const now = useNow(snap, state.fetchedAt);
  const [mode, setMode] = useState<FollowMode>("fahrer");
  return (
    <Gate state={state}>
      {snap && (
        <div className="spectator">
          {snap.project.isDemo && <div className="demo-banner">DEMO · FIKTIVE DATEN</div>}
          <header className="spec-head">
            <div className="brand">
              <Logo />
              <span className="wm">
                ALPENSTICH<small>LIVE · MARTINA → GENÈVE</small>
              </span>
            </div>
            <SignalBadge snap={snap} now={now} />
          </header>
          <div className="spec-body">
            <div className="spec-map">
              <RaceMap snap={snap} now={now} mode={mode} onModeChange={setMode} showDeviceCards={false} />
            </div>
            <SpecStats snap={snap} now={now} />
          </div>
        </div>
      )}
    </Gate>
  );
}

function SignalBadge({ snap, now }: { snap: Snapshot; now: number }) {
  const d = snap.devices.find((x) => x.role === "rider");
  const st = liveStatus(d?.position?.deviceTime, now, snap.project.settings.thresholds, d?.trackingEnabled ?? false);
  const live = st === "LIVE";
  return (
    <span className={`spec-signal ${live ? "live" : ""}`} data-testid="spec-signal">
      <span className="dot" />
      {live ? "LIVE" : d?.position ? `Letztes Signal ${formatAge(d.position.deviceTime, now)}` : "Noch kein Signal"}
    </span>
  );
}

function SpecStats({ snap, now }: { snap: Snapshot; now: number }) {
  const total = snap.route?.stats.totalM ?? 0;
  const done = snap.progress?.m ?? 0;
  const pct = total ? Math.min(100, (done / total) * 100) : 0;
  const started = snap.race.startedAt != null;
  const next = snap.stops.find((s) => s.active && !s.passed && s.status !== "skipped" && s.status !== "done" && s.kind !== "fallback" && s.m > done - 50);
  const fin = snap.race.finishEta;
  return (
    <div className="spec-stats">
      <div className="spec-progress">
        <div className="spread">
          <span>
            <b className="num spec-big">{km(done, 0)}</b> <span className="muted">von {km(total, 0)}</span>
          </span>
          <b className="num">{pct.toFixed(0)} %</b>
        </div>
        <div className="bar">
          <div style={{ width: `${pct}%` }} />
        </div>
        <div className="spread small muted">
          <span>Martina</span>
          <span>Genève</span>
        </div>
      </div>
      <div className="spec-tiles">
        <div className="spec-tile">
          <span className="label">Unterwegs seit</span>
          <b className="num">{started && snap.race.elapsedS != null ? formatDuration(snap.race.elapsedS) : "noch nicht gestartet"}</b>
          {!started && snap.project.plannedStartAt && <span className="small muted">Start geplant {formatEta(snap.project.plannedStartAt, now)}</span>}
        </div>
        <div className="spec-tile">
          <span className="label">Ankunft Genève ca.</span>
          <b className="num">{fin ? formatEta(fin.mid, now) : "–"}</b>
          {fin && (
            <span className="small muted num">
              zwischen {formatClock(fin.low)} und {formatClock(fin.high)}
            </span>
          )}
        </div>
        <div className="spec-tile">
          <span className="label">Nächste Verpflegung</span>
          <b>{next ? `${next.code} ${next.name}` : "–"}</b>
          {next && (
            <span className="small muted num">
              {next.riderEta ? `in ${formatDuration(Math.max(0, Math.round((next.riderEta.mid - now) / 1000)))} · ` : ""}
              {km(Math.max(0, next.m - done))}
            </span>
          )}
        </div>
        {snap.race.nextPass && (
          <div className="spec-tile">
            <span className="label">Nächster Pass</span>
            <b>{snap.race.nextPass.name}</b>
            <span className="small muted num">
              in {km(snap.race.nextPass.inM)}
              {snap.race.nextPass.ele != null ? ` · ${Math.round(snap.race.nextPass.ele)} m ü. M.` : ""}
            </span>
          </div>
        )}
      </div>
      <p className="tiny muted">
        Alle Zeiten sind Schätzungen aus dem bisherigen Tempo und dem Höhenprofil. Diese Ansicht ist nur zum Mitverfolgen – bitte nicht an der Strecke auf den Fahrer warten.
      </p>
    </div>
  );
}
