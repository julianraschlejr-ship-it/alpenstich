"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Snapshot } from "@/lib/core/snapshot";
import { api } from "@/lib/client/api";

export function DemoPanel({ snap, reload }: { snap: Snapshot; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const router = useRouter();
  if (!snap.project.isDemo || !snap.me.permissions.includes("demo.control")) return null;
  const act = async (body: unknown) => {
    setBusy(true);
    try {
      const r = await api<{ log: string[] }>("/api/demo/action", { body });
      setLog(r.log);
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      reload();
    }
  };
  const c = snap.clock;
  return (
    <div style={{ position: "relative" }}>
      <button className="btn sm" style={{ borderColor: "var(--demo)", color: "var(--demo)" }} onClick={() => setOpen((v) => !v)} data-testid="demo-toggle">
        Demo-Steuerung
      </button>
      {open && (
        <div className="card col" style={{ position: "absolute", right: 0, top: 34, width: 340, zIndex: 60, boxShadow: "var(--shadow)" }} data-testid="demo-panel">
          <div className="spread">
            <b>Simulation</b>
            <span className="badge demo">DEMO</span>
          </div>
          <div className="row wrap">
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "run", running: !c.running })}>
              {c.running ? "⏸ Pause" : "▶ Start"}
            </button>
            {[1, 10, 30, 60, 120].map((r) => (
              <button key={r} className={`btn sm ${c.rate === r ? "active" : ""}`} disabled={busy} onClick={() => act({ kind: "rate", rate: r })}>
                ×{r}
              </button>
            ))}
          </div>
          <div className="row wrap">
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "advance", minutes: 15 })}>
              +15 min
            </button>
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "advance", minutes: 60 })} data-testid="demo-advance-60">
              +60 min
            </button>
          </div>
          <div className="label">Szenarien</div>
          <div className="grid2">
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "halt", minutes: 5 })}>
              Fahrer hält (STOP)
            </button>
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "rider_gap", minutes: 12 })} data-testid="demo-rider-gap">
              Funkloch Fahrer 12′
            </button>
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "car_gap", minutes: 8 })}>
              Funkloch Auto 8′
            </button>
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "mechanic", minutes: 15 })}>
              Defekt 15′
            </button>
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "crew_late", minutes: 40 })}>
              Crew verspätet
            </button>
            <button className="btn sm" disabled={busy} onClick={() => act({ kind: "skip_next" })}>
              Nächsten Stopp überspringen
            </button>
          </div>
          <button
            className="btn sm danger"
            disabled={busy}
            data-testid="demo-reset"
            onClick={async () => {
              if (!confirm("Demo komplett zurücksetzen? Alle Demo-Daten werden neu erzeugt.")) return;
              setBusy(true);
              const r = await api<{ projectId: string }>("/api/demo/reset", { body: {} });
              setBusy(false);
              router.push(`/p/${r.projectId}`);
              setTimeout(() => location.reload(), 300);
            }}
          >
            Demo zurücksetzen
          </button>
          {log.length > 0 && (
            <div className="tiny muted" style={{ maxHeight: 120, overflowY: "auto" }}>
              {log.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
