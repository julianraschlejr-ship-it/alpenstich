"use client";
import { useEffect, useState } from "react";
import type { ToastMsg } from "@/lib/client/toast";

export function Toaster() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<ToastMsg>).detail;
      setItems((x) => [...x.slice(-2), t]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), t.kind === "ok" ? 2600 : 5000);
      if (t.kind !== "ok" && "vibrate" in navigator) navigator.vibrate?.(60);
    };
    window.addEventListener("alpenstich-toast", on);
    return () => window.removeEventListener("alpenstich-toast", on);
  }, []);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span aria-hidden>{t.kind === "ok" ? "✓" : "!"}</span> {t.text}
        </div>
      ))}
    </div>
  );
}
