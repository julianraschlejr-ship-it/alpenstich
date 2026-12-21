"use client";
/**
 * Lokale Ausgangswarteschlange für Nachrichten und Einsatzaktionen bei schwachem Netz.
 * Einträge bleiben "nicht zugestellt", bis der Server sie angenommen hat.
 * Konflikte (409) werden NICHT überschrieben, sondern als Konflikt markiert.
 */
import { api, HttpError } from "./api";

export interface OutboxItem {
  id: string;
  projectId: string;
  url: string;
  method: string;
  body: unknown;
  label: string;
  createdAt: number;
  state: "wartend" | "fehler" | "konflikt";
  error?: string;
  attempts: number;
}
const KEY = "alpenstich.outbox.v1";
type Listener = (items: OutboxItem[]) => void;
const listeners = new Set<Listener>();

export function readOutbox(): OutboxItem[] {
  if (typeof localStorage === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}
function write(items: OutboxItem[]) {
  localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((l) => l(items));
}
export function subscribeOutbox(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function enqueue(item: Omit<OutboxItem, "state" | "attempts">) {
  write([...readOutbox().filter((i) => i.id !== item.id), { ...item, state: "wartend", attempts: 0 }]);
  void flush();
}
export function discard(id: string) {
  write(readOutbox().filter((i) => i.id !== id));
}
let flushing = false;
export async function flush(): Promise<void> {
  if (flushing || typeof navigator === "undefined" || !navigator.onLine) return;
  flushing = true;
  try {
    for (const item of readOutbox().sort((a, b) => a.createdAt - b.createdAt)) {
      if (item.state === "konflikt") continue;
      try {
        await api(item.url, { method: item.method, body: item.body });
        write(readOutbox().filter((i) => i.id !== item.id));
      } catch (e) {
        const items = readOutbox();
        const it = items.find((i) => i.id === item.id);
        if (!it) continue;
        it.attempts++;
        if (e instanceof HttpError && e.status === 409) {
          it.state = "konflikt";
          it.error = e.message;
        } else if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429) {
          it.state = "fehler";
          it.error = e.message;
        } else {
          it.state = "wartend";
          it.error = e instanceof Error ? e.message : String(e);
        }
        write(items);
        if (!(e instanceof HttpError)) break; // Netzfehler: später erneut
      }
    }
  } finally {
    flushing = false;
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flush());
  setInterval(() => void flush(), 15000);
}
