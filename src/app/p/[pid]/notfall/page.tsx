"use client";
import { use } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { Gate, TopBar } from "@/components/Shell";
import { EmergencyPanel } from "@/components/Emergency";
import { RaceCard, MessagesPanel } from "@/components/Panels";

export default function EmergencyPage({ params }: { params: Promise<{ pid: string }> }) {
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
            <div className="split">
              <EmergencyPanel snap={snap} now={now} />
              <div className="col">
                <RaceCard />
                <MessagesPanel snap={snap} now={now} reload={state.reload} compact />
              </div>
            </div>
          </div>
        </>
      )}
    </Gate>
  );
}
