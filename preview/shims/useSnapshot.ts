import { useSyncExternalStore } from "react";
import type { Snapshot } from "@/lib/core/snapshot";
import { currentSnapshot, getVersion, getState, subscribe } from "./player";

export interface SnapshotState {
  snap: Snapshot | null;
  error: string | null;
  status: number | null;
  online: boolean;
  fromCache: boolean;
  fetchedAt: number | null;
  reload: () => void;
}

export function useSnapshot(pid: string): SnapshotState {
  void pid;
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return { snap: currentSnapshot(), error: null, status: 200, online: true, fromCache: false, fetchedAt: getState().shownAt, reload: () => {} };
}

/** In der Vorschau steht die Zeit pro Lagebild still (Alter der Positionen wie aufgezeichnet). */
export function useNow(snap: Snapshot | null): number {
  return snap?.clock.now ?? Date.now();
}
