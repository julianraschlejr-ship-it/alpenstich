"use client";
export type ToastKind = "ok" | "warn" | "crit";
export interface ToastMsg {
  id: number;
  text: string;
  kind: ToastKind;
}
let n = 0;
/** Kurze Rückmeldung unten am Bildschirm ("Gesendet", "Gespeichert" …). */
export function toast(text: string, kind: ToastKind = "ok") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ToastMsg>("alpenstich-toast", { detail: { id: ++n, text, kind } }));
}
