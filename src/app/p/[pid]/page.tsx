"use client";
import dynamic from "next/dynamic";
import { use, useEffect, useState } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { Gate, TopBar, Warnings } from "@/components/Shell";
import { NextStopPanel, RaceSummary, MessagesPanel, FuelPanel, Timeline, RoadbookTable, RaceCard } from "@/components/Panels";
import { EmergencyPanel } from "@/components/Emergency";
import { DemoPanel } from "@/components/DemoPanel";
import { Readiness } from "@/components/Readiness";
import type { FollowMode } from "@/components/RaceMap";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false, loading: () => <div className="map muted" style={{ display: "grid", placeItems: "center" }}>Karte lädt …</div> });

type Tab = "einsatz" | "nachrichten" | "verpflegung" | "notfall";

export default function CommandCenter({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const state = useSnapshot(pid);
  const { snap } = state;
  const now = useNow(snap, state.fetchedAt);
  const [mode, setMode] = useState<FollowMode>("beide");
  const [tab, setTab] = useState<Tab>("einsatz");
  const [collapsed, setCollapsed] = useState(false);
  const [wide, setWide] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    const f = () => setWide(window.innerWidth >= 1600);
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  const perms = snap?.me.permissions.includes("route.manage") ?? false;
  const unread = snap?.messages.filter((m) => m.senderUserId !== snap.me.id && !m.acks.length).length ?? 0;
  return (
    <Gate state={state}>
      {snap && (
        <div className="app app-ccc">
          <div>
            <TopBar snap={snap} now={now} state={state}>
              <DemoPanel snap={snap} reload={state.reload} />
            </TopBar>
          </div>
          <div className={`ccc ${wide ? "wide" : ""}`}>
            <RaceMap snap={snap} now={now} mode={mode} onModeChange={setMode} focusStopId={sel} />
            {wide && (
              <div className="roadbook-col">
                <div style={{ padding: "10px 10px 0" }} className="label">
                  Roadbook
                </div>
                <RoadbookTable snap={snap} now={now} selected={sel} onSelect={setSel} />
              </div>
            )}
            <aside className={`panel ${collapsed ? "collapsed" : ""}`} data-testid="ops-panel">
              <div className="tabs">
                <button className="collapse-btn" onClick={() => setCollapsed((v) => !v)} title="Panel ein-/ausklappen" style={{ flex: "0 0 40px" }}>
                  {collapsed ? "◀" : "▶"}
                </button>
                {!collapsed &&
                  (
                    [
                      ["einsatz", "Einsatz"],
                      ["nachrichten", `Nachrichten${unread ? ` (${unread})` : ""}`],
                      ["verpflegung", "Verpflegung"],
                      ["notfall", "Notfall"],
                    ] as Array<[Tab, string]>
                  ).map(([k, l]) => (
                    <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)} style={k === "notfall" ? { color: "var(--crit)" } : undefined}>
                      {l}
                    </button>
                  ))}
              </div>
              {!collapsed && (
                <div className="body">
                  {tab === "einsatz" && (
                    <>
                      {perms && <Readiness snap={snap} now={now} />}
                      <Warnings items={snap.warnings} />
                      <NextStopPanel snap={snap} now={now} reload={state.reload} />
                      <RaceSummary snap={snap} now={now} />
                      <details className="more">
                        <summary>Race Card · Funk-Codes anzeigen</summary>
                        <RaceCard />
                      </details>
                    </>
                  )}
                  {tab === "nachrichten" && <MessagesPanel snap={snap} now={now} reload={state.reload} />}
                  {tab === "verpflegung" && <FuelPanel snap={snap} now={now} reload={state.reload} />}
                  {tab === "notfall" && <EmergencyPanel snap={snap} now={now} />}
                </div>
              )}
            </aside>
          </div>
          <Timeline snap={snap} now={now} onSelect={setSel} />
        </div>
      )}
    </Gate>
  );
}
