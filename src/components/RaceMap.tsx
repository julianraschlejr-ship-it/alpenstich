"use client";
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MlMap, StyleSpecification, LngLatBoundsLike } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Snapshot, DeviceView } from "@/lib/core/snapshot";
import { liveStatus, type LiveStatus } from "@/lib/core/tracking";
import { formatAge, formatClock, km } from "@/lib/core/time";
import { PRECISION_LABEL, STOP_STATUS_LABEL } from "@/lib/core/stops";

export type FollowMode = "beide" | "fahrer" | "auto" | "stopp" | "strecke";
export const FOLLOW_LABEL: Record<FollowMode, string> = { beide: "Beide", fahrer: "Fahrer", auto: "Auto", stopp: "Stopp", strecke: "Strecke" };

interface MapConfig {
  light: string | StyleSpecification | null;
  dark: string | StyleSpecification | null;
  attribution: string;
  provider: string;
}
let workerSet = false;
let configPromise: Promise<MapConfig> | null = null;
// Statische Vorschau (ohne Server) setzt window.__ALPENSTICH_PREVIEW
type PreviewHooks = { workerUrl?: string; config?: MapConfig | Promise<MapConfig> };
const preview = () => (typeof window !== "undefined" ? (window as unknown as { __ALPENSTICH_PREVIEW?: PreviewHooks }).__ALPENSTICH_PREVIEW : undefined);
const getConfig = () => (configPromise ??= preview()?.config ? Promise.resolve(preview()!.config!) : fetch("/api/config").then((r) => r.json()).catch(() => ({ light: null, dark: null, attribution: "", provider: "none" })));

const COLORS = {
  light: { rider: "#d6336c", car: "#1864ab", casing: "#ffffff", bg: "#e9ecef", trail: "#495057", gap: "#868e96" },
  dark: { rider: "#ff5c8a", car: "#4dabf7", casing: "#0b0f14", bg: "#1b222b", trail: "#adb5bd", gap: "#868e96" },
};

function blankStyle(dark: boolean): StyleSpecification {
  return { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": dark ? COLORS.dark.bg : COLORS.light.bg } }] };
}

const isDark = () => typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";

function deviceStatus(d: DeviceView | null | undefined, now: number, snap: Snapshot): LiveStatus {
  return liveStatus(d?.position?.deviceTime, now, snap.project.settings.thresholds, d?.trackingEnabled ?? false);
}

export interface RaceMapProps {
  snap: Snapshot;
  now: number;
  mode: FollowMode;
  onModeChange?: (m: FollowMode) => void;
  showDeviceCards?: boolean;
  pickMode?: "rider" | "parking" | null;
  onPick?: (p: { lat: number; lon: number }) => void;
  focusStopId?: string | null;
  compact?: boolean;
}

export default function RaceMap({ snap, now, mode, onModeChange, showDeviceCards = true, pickMode, onPick, focusStopId, compact }: RaceMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markers = useRef<Map<string, maplibregl.Marker>>(new Map());
  const [ready, setReady] = useState(0);
  const [basemap, setBasemap] = useState<"loading" | "ok" | "blank">("loading");
  const [attribution, setAttribution] = useState("");
  const [followPaused, setFollowPaused] = useState(false);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;

  /* ---------- Initialisierung ---------- */
  useEffect(() => {
    let cancelled = false;
    let map: MlMap | null = null;
    (async () => {
      if (!workerSet) {
        maplibregl.setWorkerUrl(preview()?.workerUrl ?? "/vendor/maplibre-gl-worker.mjs");
        workerSet = true;
      }
      const cfg = await getConfig();
      if (cancelled || !el.current) return;
      const url = isDark() ? (cfg.dark ?? cfg.light) : cfg.light;
      setAttribution(cfg.attribution);
      const b = snapRef.current.route?.stats.bbox;
      const m0 = new maplibregl.Map({
        container: el.current,
        style: url ?? blankStyle(isDark()),
        bounds: b ? ([b[0], b[1], b[2], b[3]] as LngLatBoundsLike) : undefined,
        center: b ? undefined : [8.3, 46.7],
        zoom: b ? undefined : 7,
        fitBoundsOptions: { padding: 40 },
        attributionControl: false,
        cooperativeGestures: false,
      });
      map = m0;
      const map1 = m0;
      mapRef.current = m0;
      (window as unknown as { __raceMap?: MlMap }).__raceMap = m0; // für E2E-Prüfungen
      map1.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");
      map1.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
      if (cfg.attribution) map1.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: cfg.attribution }), "bottom-right");
      let fellBack = !url;
      const fallback = () => {
        if (fellBack || !map1) return;
        fellBack = true;
        setBasemap("blank");
        map1.setStyle(blankStyle(isDark()));
      };
      const timer = setTimeout(() => {
        if (!map1.isStyleLoaded()) fallback();
      }, 6000);
      map1.on("error", (e) => {
        // Einzelne Kacheln dürfen fehlschlagen (Funkloch, Rand der Karte) – dann NICHT die ganze Karte abschalten.
        const ev = e as unknown as { tile?: unknown; sourceId?: string; error?: { message?: string } };
        if (ev.tile || ev.sourceId) return;
        const msg = String(ev.error?.message ?? "");
        if (!map1.isStyleLoaded() && /style|Failed to fetch|NetworkError|404|403/i.test(msg)) fallback();
      });
      map1.on("style.load", () => {
        clearTimeout(timer);
        if (!fellBack) setBasemap("ok");
        else setBasemap("blank");
        lastData.delete(map1); // neue Quellen nach Stilwechsel
        addLayers(map1);
        updateSources(map1, snapRef.current);
        setReady((n) => n + 1);
      });
      const pause = (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) {
          lastFit.delete(map1);
          setFollowPaused(true);
        }
      };
      map1.on("dragstart", pause);
      map1.on("zoomstart", pause);
      map1.on("rotatestart", pause);
      map1.on("pitchstart", pause);
      // Bei Übersichts-Zoom Beschriftungen ausdünnen, damit die Route sichtbar bleibt
      const zoomClass = () => {
        const z = map1.getZoom();
        if (el.current) el.current.dataset.z = z < 8 ? "low" : z < 10 ? "mid" : "high";
      };
      zoomClass();
      map1.on("zoomend", zoomClass);
      map1.on("moveend", zoomClass);
      const ro = new ResizeObserver(() => map1.resize());
      ro.observe(el.current);
      map1.once("remove", () => ro.disconnect());
      map1.on("click", (e) => {
        if (pickModeRef.current && pickRef.current) pickRef.current({ lat: e.lngLat.lat, lon: e.lngLat.lng });
      });
    })();
    return () => {
      cancelled = true;
      markers.current.forEach((m) => m.remove());
      markers.current.clear();
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const m = mapRef.current;
    if (m) m.getCanvas().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode, ready]);

  /* ---------- Daten aktualisieren ---------- */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.isStyleLoaded()) return;
    updateSources(map, snap);
    updateMarkers(map, snap, now, markers.current, focusStopId ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, ready, Math.floor(now / 5000), focusStopId]);

  /* ---------- Folgen ---------- */
  useEffect(() => {
    setFollowPaused(false);
  }, [mode]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || followPaused) return;
    applyFollow(map, snap, mode, compact, !!showDeviceCards);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, mode, ready, followPaused]);

  const rider = snap.devices.find((d) => d.role === "rider");
  const car = snap.devices.find((d) => d.role === "vehicle");

  return (
    <div className="mapwrap" style={{ height: "100%" }}>
      <div ref={el} className="map" data-testid="race-map" style={{ position: "absolute", inset: 0 }} />
      {onModeChange && (
        <div className="map-ctrl">
          <div className="seg" role="group" aria-label="Kartenansicht">
            {(snap.me.role === "guest" ? (["fahrer", "strecke"] as FollowMode[]) : (Object.keys(FOLLOW_LABEL) as FollowMode[])).map((k) => (
              <button key={k} className={mode === k && !followPaused ? "on" : ""} onClick={() => (mode === k ? setFollowPaused(false) : onModeChange(k))}>
                {FOLLOW_LABEL[k]}
              </button>
            ))}
          </div>
          {followPaused && (
            <div className="follow-note" data-testid="follow-paused">
              Auto-Follow pausiert (manuell verschoben) –{" "}
              <button className="btn sm" onClick={() => setFollowPaused(false)}>
                fortsetzen
              </button>
            </div>
          )}
          {pickMode && <div className="follow-note">Klick auf Karte setzt {pickMode === "rider" ? "Fahrer-Treffpunkt" : "Parkplatz-Einfahrt"}</div>}
        </div>
      )}
      {showDeviceCards && (
        <div className="map-devices">
          <DeviceCard d={rider} snap={snap} now={now} />
          <DeviceCard d={car} snap={snap} now={now} />
        </div>
      )}
      {!compact && snap.me.role !== "guest" && (
        <div className="map-legend">
          <span>
            <span className="legend-line" style={{ borderColor: "var(--rider)" }} />
            Fahrerroute (GPX{snap.route?.isDemo ? ", DEMO" : ""})
          </span>
          <span>
            <span className="legend-line" style={{ borderColor: "var(--car)", borderTopStyle: "dashed" }} />
            Autoroute geplant ({snap.routing.isDemo ? "DEMO-Routing" : snap.routing.provider})
          </span>
          <span>
            <span className="legend-line" style={{ borderColor: "var(--car)" }} />
            Auto → nächster Parkplatz
          </span>
          <span className="muted small">● Treffpunkt Fahrer · ▣ P = Parkplatz-Einfahrt · ◌ = nur Schätzung</span>
        </div>
      )}
      {!snap.route && (
        <div className="noroute-note" data-testid="no-route">
          <b>Noch keine Route geladen.</b> {snap.me.role === "guest" ? "Die Strecke erscheint, sobald das Team sie hinterlegt hat." : "Admin: Roadbook → Fahrer-GPX → GPX-Datei importieren."}
        </div>
      )}
      {basemap === "blank" && (
        <div className="basemap-note">Keine Hintergrundkarte (offline) – Route und Positionen sind trotzdem sichtbar.</div>
      )}
      {basemap === "ok" && attribution && null}
    </div>
  );
}

export function DeviceCard({ d, snap, now }: { d: DeviceView | undefined; snap: Snapshot; now: number }) {
  const role = d?.role ?? "rider";
  const st = deviceStatus(d, now, snap);
  const p = d?.position;
  const stale = st !== "LIVE";
  return (
    <div className={`devcard ${role} ${stale ? "stale" : ""}`} data-testid={`devcard-${role}`}>
      <div className="spread">
        <span className="t">{role === "rider" ? "F · Fahrer" : "A · Begleitauto"}</span>
        <span className={`badge ${st}`} data-testid={`status-${role}`}>
          {st}
        </span>
      </div>
      <div className="muted small">
        {d ? `${d.personName ?? d.label} · ${d.source === "simulation" ? "SIMULATION" : d.source}` : "kein Gerät eingerichtet"}
        {d && !d.trackingEnabled ? " · Tracking gestoppt" : ""}
      </div>
      {p ? (
        <div className="num" style={{ marginTop: 3 }}>
          <div>
            <b>{formatClock(p.deviceTime, true)}</b> · {formatAge(p.deviceTime, now)}
          </div>
          <div className="muted small">
            ±{p.accuracyM != null ? `${Math.round(p.accuracyM)} m` : "?"} · {p.speedMps != null ? `${(p.speedMps * 3.6).toFixed(0)} km/h` : "– km/h"}
            {p.headingDeg != null ? ` · ${Math.round(p.headingDeg)}°` : ""} · Akku {p.batteryPct != null ? `${Math.round(p.batteryPct)} %` : "–"}
          </div>
          {role === "rider" && snap.progress && (
            <div className="small">
              km {km(snap.progress.m).replace(" km", "")} · Abw. GPX {snap.progress.offTrackM != null ? `${Math.round(snap.progress.offTrackM)} m` : "–"}
              {snap.progress.state !== "ok" ? ` · ${snap.progress.state}` : ""}
            </div>
          )}
        </div>
      ) : (
        <div className="small muted">Keine Position empfangen.</div>
      )}
    </div>
  );
}

/* ================= Karten-Ebenen ================= */
function addLayers(map: MlMap) {
  const c = isDark() ? COLORS.dark : COLORS.light;
  const empty = { type: "FeatureCollection", features: [] } as GeoJSON.FeatureCollection;
  const src = (id: string) => !map.getSource(id) && map.addSource(id, { type: "geojson", data: empty });
  ["rider-route", "car-planned", "car-live", "trail-rider", "trail-car", "footpaths", "gaps"].forEach(src);
  const lay = (l: maplibregl.LayerSpecification) => !map.getLayer(l.id) && map.addLayer(l);
  lay({ id: "car-planned-casing", type: "line", source: "car-planned", paint: { "line-color": c.casing, "line-width": 6, "line-opacity": 0.8 }, layout: { "line-join": "round", "line-cap": "round" } });
  lay({ id: "car-planned", type: "line", source: "car-planned", paint: { "line-color": c.car, "line-width": 3.2, "line-dasharray": [2, 1.6] }, layout: { "line-join": "round" } });
  lay({ id: "rider-route-casing", type: "line", source: "rider-route", paint: { "line-color": c.casing, "line-width": 8.5 }, layout: { "line-join": "round", "line-cap": "round" } });
  lay({ id: "rider-route", type: "line", source: "rider-route", paint: { "line-color": c.rider, "line-width": 4.5 }, layout: { "line-join": "round", "line-cap": "round" } });
  lay({ id: "car-live-casing", type: "line", source: "car-live", paint: { "line-color": c.casing, "line-width": 8 }, layout: { "line-join": "round", "line-cap": "round" } });
  lay({ id: "car-live", type: "line", source: "car-live", paint: { "line-color": c.car, "line-width": 4.5 }, layout: { "line-join": "round", "line-cap": "round" } });
  lay({ id: "trail-rider", type: "line", source: "trail-rider", paint: { "line-color": c.rider, "line-width": 2, "line-opacity": 0.45, "line-dasharray": [1, 1] } });
  lay({ id: "trail-car", type: "line", source: "trail-car", paint: { "line-color": c.car, "line-width": 2, "line-opacity": 0.45, "line-dasharray": [1, 1] } });
  lay({ id: "footpaths", type: "line", source: "footpaths", paint: { "line-color": c.trail, "line-width": 1.5, "line-dasharray": [1, 2] } });
  lay({ id: "gaps", type: "circle", source: "gaps", paint: { "circle-radius": 6, "circle-color": c.casing, "circle-stroke-color": c.gap, "circle-stroke-width": 2 } });
}

// Nur geänderte Daten an MapLibre geben: setData mit identischem Inhalt würde die
// Kacheln neu aufbauen (Flackern / teilweise fehlende Linien bei kleinen Zoomstufen).
const lastData = new WeakMap<MlMap, Map<string, string>>();
function setData(map: MlMap, id: string, data: GeoJSON.GeoJSON) {
  const s = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (!s) return;
  let cache = lastData.get(map);
  if (!cache) lastData.set(map, (cache = new Map()));
  const key = JSON.stringify(data);
  if (cache.get(id) === key) return;
  cache.set(id, key);
  s.setData(data as GeoJSON.FeatureCollection);
}

function updateSources(map: MlMap, snap: Snapshot) {
  const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
  setData(map, "rider-route", snap.route ? fc([{ type: "Feature", properties: {}, geometry: snap.route.display }]) : fc([]));
  setData(
    map,
    "car-planned",
    fc(snap.plannedLegs.filter((l) => l.ok && l.coordinates).map((l) => ({ type: "Feature", properties: { demo: l.isDemo }, geometry: { type: "LineString", coordinates: l.coordinates! } }))),
  );
  const live = snap.next?.car.leg;
  setData(map, "car-live", live?.ok && live.coordinates ? fc([{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: live.coordinates } }]) : fc([]));
  const trail = (role: string) => snap.devices.find((d) => d.role === role)?.trail ?? [];
  const tr = trail("rider");
  const tc = trail("vehicle");
  setData(map, "trail-rider", fc(tr.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: tr } }] : []));
  setData(map, "trail-car", fc(tc.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: tc } }] : []));
  setData(
    map,
    "footpaths",
    fc(snap.stops.filter((s) => s.rider && s.parking).map((s) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[s.parking!.lon, s.parking!.lat], [s.rider!.lon, s.rider!.lat]] } }))),
  );
  setData(map, "gaps", fc((snap.route?.stats.gaps ?? []).flatMap((g) => [g.from, g.to].map((p) => ({ type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] } })))));
}

function html(s: string) {
  const d = document.createElement("div");
  d.innerHTML = s;
  return d.firstElementChild as HTMLElement;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function upsert(map: MlMap, store: Map<string, maplibregl.Marker>, key: string, lngLat: [number, number], node: string, popup?: string, z = 0) {
  let m = store.get(key);
  if (m && (m as unknown as { __html?: string }).__html !== node) {
    m.remove();
    store.delete(key);
    m = undefined;
  }
  if (!m) {
    const e = html(node);
    e.style.zIndex = String(z);
    m = new maplibregl.Marker({ element: e, anchor: "center" }).setLngLat(lngLat);
    if (popup) m.setPopup(new maplibregl.Popup({ offset: 18, maxWidth: "300px" }).setHTML(popup));
    (m as unknown as { __html?: string }).__html = node;
    m.addTo(map);
    store.set(key, m);
  } else {
    m.setLngLat(lngLat);
    if (popup) m.getPopup()?.setHTML(popup);
  }
}

function updateMarkers(map: MlMap, snap: Snapshot, now: number, store: Map<string, maplibregl.Marker>, focusStopId: string | null) {
  const keep = new Set<string>();
  const nextId = snap.next?.stopId;
  for (const s of snap.stops) {
    const cls = [s.id === nextId ? "next" : "", !["confirmed", "done"].includes(s.status) ? "unconfirmed" : "", s.status === "skipped" ? "skipped" : "", s.status === "done" ? "done" : ""].join(" ");
    if (snap.me.role === "guest") {
      // Zuschauer: Verpflegungspunkt nur als Markierung auf der Route (keine Treffpunkt-Koordinaten)
      if (!s.estimatedPoint || !s.active || s.status === "skipped" || s.kind === "fallback") continue;
      const k = `spec-${s.id}`;
      keep.add(k);
      const eta = s.riderEta && !s.passed && s.status !== "done" ? `<br>Ankunft ca. ${formatClock(s.riderEta.mid)}` : s.status === "done" || s.passed ? "<br>passiert" : "";
      upsert(map, store, k, [s.estimatedPoint.lon, s.estimatedPoint.lat], `<div class="mk"><div class="mk-stop ${s.status === "done" || s.passed ? "done" : ""}">${esc(s.code)}</div></div>`, `<b>${esc(s.code)} ${esc(s.name)}</b><br>Verpflegung · km ${(s.m / 1000).toFixed(0)}${eta}`, 10);
      continue;
    }
    const pop = `<b>${esc(s.code)} ${esc(s.name)}</b><br>${STOP_STATUS_LABEL[s.status]} · ${s.kind}${s.isDemoPin ? " · <b>FIKTIVER DEMO-PIN</b>" : ""}<br>km ${(s.m / 1000).toFixed(1)}${s.mSource === "plan" ? " (Planwert)" : ""}<br>Treffpunkt: ${PRECISION_LABEL[s.riderPrecision]}<br>Parkplatz: ${PRECISION_LABEL[s.parkingPrecision]}`;
    if (s.rider) {
      const k = `stop-${s.id}`;
      keep.add(k);
      upsert(map, store, k, [s.rider.lon, s.rider.lat], `<div class="mk"><div class="mk-stop ${cls}" ${s.id === focusStopId ? 'style="outline:3px solid var(--car)"' : ""}>${esc(s.code)}</div></div>`, pop, s.id === nextId ? 40 : 10);
    } else if (s.estimatedPoint && s.active) {
      const k = `est-${s.id}`;
      keep.add(k);
      upsert(map, store, k, [s.estimatedPoint.lon, s.estimatedPoint.lat], `<div class="mk" title="Nur Schätzung"><div class="mk-est"></div><div class="mk-label">${esc(s.code)}?</div></div>`, `${pop}<br><i>Kein Treffpunkt gesetzt – Position ist nur eine Schätzung bei Plan-km auf der GPX.</i>`, 5);
    }
    if (s.parking) {
      const k = `park-${s.id}`;
      keep.add(k);
      const approx = s.parkingPrecision !== "verified";
      upsert(map, store, k, [s.parking.lon, s.parking.lat], `<div class="mk"><div class="mk-park ${approx ? "approx" : ""}">P</div></div>`, `<b>Parkplatz-Einfahrt ${esc(s.code)}</b><br>${PRECISION_LABEL[s.parkingPrecision]}<br>${s.parking.lat.toFixed(5)}, ${s.parking.lon.toFixed(5)}`, 8);
    }
  }
  for (const p of snap.pois) {
    const k = `poi-${p.id}`;
    keep.add(k);
    const icon = p.kind === "pass" ? "▲" : p.kind === "hazard" ? "⚠" : p.kind === "border" ? "⇄" : "i";
    upsert(map, store, k, [p.lon, p.lat], `<div class="mk"><div class="mk-poi ${p.kind}">${icon} ${esc(p.name)}</div></div>`, `${esc(p.name)}${p.note ? `<br>${esc(p.note)}` : ""}`, 2);
  }
  for (const d of snap.devices) {
    if (!d.position) continue;
    const st = deviceStatus(d, now, snap);
    const stale = st !== "LIVE";
    const k = `dev-${d.id}`;
    keep.add(k);
    const label = stale ? `${st} · ${formatAge(d.position.deviceTime, now)}` : d.role === "rider" ? "Fahrer" : "Auto";
    const heading = d.position.headingDeg != null && !stale ? `<div class="mk-heading" style="color:${d.role === "rider" ? "var(--rider)" : "var(--car)"};transform:rotate(${Math.round(d.position.headingDeg)}deg)"></div>` : "";
    const node = `<div class="mk ${stale ? "stale" : ""}" data-testid="marker-${d.role}"><div class="${d.role === "rider" ? "mk-rider" : "mk-car"}">${heading}${d.role === "rider" ? "F" : "A"}</div><div class="mk-label ${st === "OFFLINE" ? "stale" : ""}">${esc(label)}</div></div>`;
    upsert(map, store, k, [d.position.lon, d.position.lat], node, `<b>${esc(d.personName ?? d.label)}</b> (${d.role === "rider" ? "Fahrer" : "Begleitauto"})<br>${st} · ${formatClock(d.position.deviceTime, true)} (${formatAge(d.position.deviceTime, now)})<br>Empfangen ${formatClock(d.position.receivedAt, true)} · ±${d.position.accuracyM != null ? Math.round(d.position.accuracyM) : "?"} m`, d.role === "rider" ? 60 : 50);
  }
  for (const [k, m] of store) if (!keep.has(k)) {
    m.remove();
    store.delete(k);
  }
}

const lastFit = new WeakMap<MlMap, string>();
function applyFollow(map: MlMap, snap: Snapshot, mode: FollowMode, compact?: boolean, cards?: boolean) {
  const pad = compact ? 30 : { top: 70, bottom: 110, left: 60, right: cards ? 300 : 60 };
  // Gesamtstrecke nur einmal pro Route/Modus einpassen – ständiges Neu-Einpassen
  // würde die Kamera dauernd animieren und Kacheln nie fertig zeichnen lassen.
  if (mode !== "strecke") lastFit.delete(map);
  else if (lastFit.get(map) === snap.route?.id) return;
  const rider = snap.devices.find((d) => d.role === "rider")?.position;
  const car = snap.devices.find((d) => d.role === "vehicle")?.position;
  const next = snap.stops.find((s) => s.id === snap.next?.stopId);
  const pts: Array<[number, number]> = [];
  const add = (p?: { lat: number; lon: number } | null) => p && pts.push([p.lon, p.lat]);
  if (mode === "strecke" && snap.route) {
    const b = snap.route.stats.bbox;
    map.fitBounds([b[0], b[1], b[2], b[3]], { padding: pad, duration: 600 });
    lastFit.set(map, snap.route.id);
    return;
  }
  if (mode === "fahrer" && rider) return void map.easeTo({ center: [rider.lon, rider.lat], zoom: Math.max(map.getZoom(), 12), duration: 600 });
  if (mode === "auto" && car) return void map.easeTo({ center: [car.lon, car.lat], zoom: Math.max(map.getZoom(), 12), duration: 600 });
  if (mode === "stopp") {
    add(next?.rider);
    add(next?.parking);
    add(car);
  } else {
    add(rider);
    add(car);
    add(next?.rider);
  }
  if (!pts.length) {
    if (snap.route) {
      const b = snap.route.stats.bbox;
      map.fitBounds([b[0], b[1], b[2], b[3]], { padding: pad, duration: 0 });
    }
    return;
  }
  if (pts.length === 1) return void map.easeTo({ center: pts[0], zoom: 13, duration: 600 });
  const lons = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  map.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], { padding: pad, maxZoom: 15, duration: 600 });
}
