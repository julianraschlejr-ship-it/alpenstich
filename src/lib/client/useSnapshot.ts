"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Snapshot } from "@/lib/core/snapshot";
import { api, HttpError } from "./api";

const cacheKey = (pid: string) => `alpenstich.snapshot.${pid}`;

export interface SnapshotState {
  snap: Snapshot | null;
  error: string | null;
  status: number | null;
  online: boolean;
  fromCache: boolean;
  fetchedAt: number | null; // Echtzeit des letzten erfolgreichen Abrufs
  reload: () => void;
}

/**
 * Lädt den Lage-Snapshot, aktualisiert über SSE (Invalidierung) + Polling-Fallback
 * und hält die letzte Lage lokal für Offline-Betrieb (Roadbook, Pins, Kontakte).
 */
export function useSnapshot(pid: string): SnapshotState {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [online, setOnline] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const inflight = useRef(false);
  const again = useRef(false);

  const load = useCallback(async () => {
    if (inflight.current) {
      again.current = true;
      return;
    }
    inflight.current = true;
    try {
      const s = await api<Snapshot>(`/api/p/${pid}/state`);
      setSnap(s);
      setError(null);
      setStatus(200);
      setFromCache(false);
      setOnline(true);
      setFetchedAt(Date.now());
      try {
        localStorage.setItem(cacheKey(pid), JSON.stringify({ s, at: Date.now() }));
      } catch {}
    } catch (e) {
      if (e instanceof HttpError) {
        setStatus(e.status);
        setError(e.message);
      } else {
        setOnline(false);
        setError("Keine Verbindung – zeige zuletzt geladene Daten");
        if (!snap) {
          try {
            const c = JSON.parse(localStorage.getItem(cacheKey(pid)) ?? "null");
            if (c?.s) {
              setSnap(c.s);
              setFromCache(true);
              setFetchedAt(c.at);
            }
          } catch {}
        }
      }
    } finally {
      inflight.current = false;
      if (again.current) {
        again.current = false;
        setTimeout(load, 150);
      }
    }
  }, [pid, snap]);

  useEffect(() => {
    // sofort aus dem Cache anzeigen (schneller Start, offline nutzbar)
    try {
      const c = JSON.parse(localStorage.getItem(cacheKey(pid)) ?? "null");
      if (c?.s) {
        setSnap(c.s);
        setFromCache(true);
        setFetchedAt(c.at);
      }
    } catch {}
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  useEffect(() => {
    let es: EventSource | null = null;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const trigger = () => {
      if (debounce) return;
      debounce = setTimeout(() => {
        debounce = null;
        void load();
      }, 400);
    };
    try {
      es = new EventSource(`/api/p/${pid}/stream`);
      ["position", "message", "stop", "route", "state", "clock"].forEach((t) => es!.addEventListener(t, trigger));
      es.onerror = () => setOnline(navigator.onLine);
    } catch {}
    const poll = setInterval(() => void load(), snap?.clock.simulated ? 3000 : 10000);
    const on = () => {
      setOnline(true);
      void load();
    };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      es?.close();
      clearInterval(poll);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      if (debounce) clearTimeout(debounce);
    };
  }, [pid, load, snap?.clock.simulated]);

  return { snap, error, status, online, fromCache, fetchedAt, reload: load };
}

/** "Jetzt" in Projektzeit (bei Demo: Simulationsuhr, interpoliert). */
export function useNow(snap: Snapshot | null, fetchedAt: number | null, intervalMs = 1000): number {
  const [real, setReal] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setReal(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  if (!snap || !fetchedAt) return real;
  const c = snap.clock;
  if (!c.simulated) return real;
  return c.running ? c.now + (real - fetchedAt) * c.rate : c.now;
}
