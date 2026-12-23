"use client";
import Link from "next/link";
import { useState } from "react";
import type { Snapshot } from "@/lib/core/snapshot";
import { liveStatus } from "@/lib/core/tracking";

interface Item {
  key: string;
  ok: boolean;
  title: string;
  detail: string;
  href?: string;
  action?: string;
}

/** Was vor dem Start erledigt sein muss – aus dem aktuellen Lagebild abgeleitet, nichts wird geraten. */
export function readinessItems(snap: Snapshot, now: number): Item[] {
  const pid = snap.project.id;
  const planned = snap.stops.filter((s) => s.kind === "planned" && s.active && s.status !== "skipped");
  const ready = planned.filter((s) => ["confirmed", "done"].includes(s.status) && s.rider && s.parking);
  const dev = (role: "rider" | "vehicle") => snap.devices.find((d) => d.role === role);
  const live = (role: "rider" | "vehicle") => liveStatus(dev(role)?.position?.deviceTime, now, snap.project.settings.thresholds, dev(role)?.trackingEnabled ?? false) === "LIVE";
  const phones = snap.emergency?.contacts.filter((c) => c.phone).length ?? 0;
  return [
    {
      key: "route",
      ok: !!snap.route && !snap.route.isDemo,
      title: "Fahrer-Route importiert",
      detail: snap.route ? `${snap.route.label ?? snap.route.filename} · ${(snap.route.stats.totalM / 1000).toFixed(0)} km` : "Noch keine GPX-Datei",
      href: `/p/${pid}/roadbook?tab=route`,
      action: "GPX importieren",
    },
    {
      key: "stops",
      ok: planned.length > 0 && ready.length === planned.length,
      title: "Stopps bestätigt",
      detail: planned.length ? `${ready.length} von ${planned.length} mit Treffpunkt und Parkplatz-Einfahrt` : "Noch keine geplanten Stopps",
      href: `/p/${pid}/roadbook?tab=stopps`,
      action: "Pins setzen",
    },
    {
      key: "rider",
      ok: live("rider"),
      title: "Fahrer-Handy sendet",
      detail: dev("rider") ? (live("rider") ? "LIVE" : "eingerichtet, aber gerade kein Signal") : "Noch kein Gerät",
      href: dev("rider") ? `/p/${pid}/fahrer` : `/p/${pid}/verwaltung`,
      action: dev("rider") ? "Senden einschalten" : "Gerät einrichten",
    },
    {
      key: "car",
      ok: live("vehicle"),
      title: "Auto-Handy sendet",
      detail: dev("vehicle") ? (live("vehicle") ? "LIVE" : "eingerichtet, aber gerade kein Signal") : "Noch kein Gerät",
      href: dev("vehicle") ? `/p/${pid}/fahrzeug` : `/p/${pid}/verwaltung`,
      action: dev("vehicle") ? "Senden einschalten" : "Gerät einrichten",
    },
    {
      key: "phones",
      ok: phones >= 2,
      title: "Notfall-Telefonnummern",
      detail: `${phones} Person${phones === 1 ? "" : "en"} mit Telefonnummer`,
      href: `/p/${pid}/verwaltung`,
      action: "Nummern ergänzen",
    },
    {
      key: "border",
      ok: snap.project.settings.borderKm != null,
      title: "Grenze Frankreich gesetzt",
      detail: snap.project.settings.borderKm != null ? `ab km ${snap.project.settings.borderKm} gilt Notruf 112 (FR)` : "Für den richtigen Notruf-Hinweis",
      href: `/p/${pid}/roadbook?tab=einstellungen`,
      action: "Einstellen",
    },
  ];
}

export function Readiness({ snap, now, always = false }: { snap: Snapshot; now: number; always?: boolean }) {
  const items = readinessItems(snap, now);
  const done = items.filter((i) => i.ok).length;
  const [open, setOpen] = useState(done < items.length);
  const raceStarted = snap.race.startedAt != null && !snap.project.isDemo;
  if (!always && (done === items.length || raceStarted)) return null;
  const pct = Math.round((done / items.length) * 100);
  return (
    <div className="card readiness" data-testid="readiness">
      <button className="readiness-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>
          <span className="label">Startbereitschaft</span>
          <b>{done === items.length ? "Alles bereit für den Start" : `${done} von ${items.length} erledigt`}</b>
        </span>
        <span className="ring" style={{ ["--p" as string]: `${pct}%` }}>
          <span>{pct}%</span>
        </span>
      </button>
      {open && (
        <ul className="checklist">
          {items.map((i) => (
            <li key={i.key} className={i.ok ? "ok" : ""}>
              <span className="tick" aria-hidden>{i.ok ? "✓" : ""}</span>
              <span className="txt">
                <b>{i.title}</b>
                <span className="small muted">{i.detail}</span>
              </span>
              {!i.ok && i.href && (
                <Link className="btn sm" href={i.href}>
                  {i.action}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
