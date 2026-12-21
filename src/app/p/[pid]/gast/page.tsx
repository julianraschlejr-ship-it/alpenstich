"use client";
import dynamic from "next/dynamic";
import { use, useState } from "react";
import { useSnapshot, useNow } from "@/lib/client/useSnapshot";
import { Gate, TopBar } from "@/components/Shell";
import type { FollowMode } from "@/components/RaceMap";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false });

/** Gast: nur Live-Karte, ohne sensible Details (keine Kontakte, Notizen, Nachrichten, Verpflegung). */
export default function GuestView({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const state = useSnapshot(pid);
  const { snap } = state;
  const now = useNow(snap, state.fetchedAt);
  const [mode, setMode] = useState<FollowMode>("beide");
  return (
    <Gate state={state}>
      {snap && (
        <div className="app" style={{ gridTemplateRows: "auto 1fr" }}>
          <div>
            <TopBar snap={snap} now={now} state={state} />
          </div>
          <RaceMap snap={snap} now={now} mode={mode} onModeChange={setMode} />
        </div>
      )}
    </Gate>
  );
}
