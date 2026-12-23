/// <reference types="geojson" />
import type { Db } from "./db";
import { mergeSettings, type ProjectSettings } from "@/lib/core/settings";
import type { PackedPoint, RouteStats } from "@/lib/core/gpx";
import type { StopLike, StopKind, StopStatus, PinPrecision } from "@/lib/core/stops";
import { RouteIndex } from "@/lib/core/route";

const ms = (d: Date | null | undefined) => (d ? d.getTime() : null);

export interface Project {
  id: string;
  name: string;
  isDemo: boolean;
  plannedStartAt: number | null;
  targetDurationS: number;
  settings: ProjectSettings;
  activeRouteVersionId: string | null;
}

export async function getProject(db: Db, id: string): Promise<Project | null> {
  const r = await db.one<{
    id: string;
    name: string;
    is_demo: boolean;
    planned_start_at: Date | null;
    target_duration_s: number;
    settings: unknown;
    active_route_version_id: string | null;
  }>(`select * from projects where id=$1`, [id]);
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    isDemo: r.is_demo,
    plannedStartAt: ms(r.planned_start_at),
    targetDurationS: r.target_duration_s,
    settings: mergeSettings(r.settings),
    activeRouteVersionId: r.active_route_version_id,
  };
}

/* ---------------------------- Clock (Demo-Simulationszeit) ---------------------------- */
export interface Clock {
  now: number;
  simulated: boolean;
  rate: number;
  running: boolean;
}
export interface SimClock {
  baseReal: number;
  baseSim: number;
  rate: number;
  running: boolean;
}
export function clockNow(c: SimClock, real = Date.now()) {
  return c.running ? c.baseSim + (real - c.baseReal) * c.rate : c.baseSim;
}
export async function projectClock(db: Db, project: Pick<Project, "id" | "isDemo">): Promise<Clock> {
  if (!project.isDemo) return { now: Date.now(), simulated: false, rate: 1, running: true };
  const r = await db.one<{ state: { clock?: SimClock } }>(`select state from demo_state where project_id=$1`, [project.id]);
  const c = r?.state?.clock;
  if (!c) return { now: Date.now(), simulated: true, rate: 1, running: false };
  return { now: clockNow(c), simulated: true, rate: c.rate, running: c.running };
}

/* ---------------------------- Routen ---------------------------- */
export interface RouteVersion {
  id: string;
  version: number;
  isDemo: boolean;
  label: string | null;
  originalFilename: string;
  originalSha256: string;
  stats: RouteStats;
  createdAt: number;
}
export interface LoadedRoute extends RouteVersion {
  index: RouteIndex;
  display: GeoJSON.MultiLineString;
  profile: Array<[number, number]>;
  waypoints: unknown[];
  warnings: string[];
}

declare global {
  // eslint-disable-next-line no-var
  var __routeCache: Map<string, LoadedRoute> | undefined;
}
export async function loadRoute(db: Db, routeVersionId: string | null): Promise<LoadedRoute | null> {
  if (!routeVersionId) return null;
  globalThis.__routeCache ??= new Map();
  const cached = globalThis.__routeCache.get(routeVersionId);
  if (cached) return cached;
  const r = await db.one<{
    id: string;
    version: number;
    is_demo: boolean;
    label: string | null;
    original_filename: string;
    original_sha256: string;
    stats: RouteStats;
    points: PackedPoint[];
    display_geojson: GeoJSON.MultiLineString;
    profile: Array<[number, number]>;
    waypoints: unknown[];
    warnings: string[];
    created_at: Date;
  }>(`select * from route_versions where id=$1`, [routeVersionId]);
  if (!r) return null;
  const lr: LoadedRoute = {
    id: r.id,
    version: r.version,
    isDemo: r.is_demo,
    label: r.label,
    originalFilename: r.original_filename,
    originalSha256: r.original_sha256,
    stats: r.stats,
    createdAt: r.created_at.getTime(),
    index: new RouteIndex(r.points),
    display: r.display_geojson,
    profile: r.profile,
    waypoints: r.waypoints,
    warnings: r.warnings,
  };
  globalThis.__routeCache.set(routeVersionId, lr);
  if (globalThis.__routeCache.size > 20) globalThis.__routeCache.delete(globalThis.__routeCache.keys().next().value!);
  return lr;
}

export async function listRouteVersions(db: Db, projectId: string): Promise<RouteVersion[]> {
  const rows = await db.query<{
    id: string;
    version: number;
    is_demo: boolean;
    label: string | null;
    original_filename: string;
    original_sha256: string;
    stats: RouteStats;
    created_at: Date;
  }>(
    `select id, version, is_demo, label, original_filename, original_sha256, stats, created_at from route_versions where project_id=$1 order by version desc`,
    [projectId],
  );
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    isDemo: r.is_demo,
    label: r.label,
    originalFilename: r.original_filename,
    originalSha256: r.original_sha256,
    stats: r.stats,
    createdAt: r.created_at.getTime(),
  }));
}

/* ---------------------------- Stopps ---------------------------- */
export interface Stop extends StopLike {
  footpathNote: string | null;
  materials: Array<{ label: string; done: boolean }>;
  tasks: Array<{ label: string; done: boolean }>;
  accessNotes: string | null;
  parkingRights: string | null;
  passNotes: string | null;
  closures: string | null;
  routeOffsetM: number | null;
  routeVersionId: string | null;
  plannedRiderEta: number | null;
  plannedCrewEta: number | null;
  riderEtaOverride: number | null;
  crewArrivedAt: number | null;
  riderArrivedAt: number | null;
  riderDepartedAt: number | null;
  isDemoPin: boolean;
  version: number;
  updatedAt: number;
}

type StopRow = Record<string, unknown> & {
  id: string;
  code: string;
  name: string;
  sort_order: number;
  kind: StopKind;
  status: StopStatus;
  active: boolean;
  planned_km: number;
  route_m: number | null;
  rider_lat: number | null;
  rider_lon: number | null;
  parking_lat: number | null;
  parking_lon: number | null;
  rider_precision: PinPrecision;
  parking_precision: PinPrecision;
  max_stop_min: number;
  fallback_stop_id: string | null;
};

export function mapStop(r: StopRow): Stop {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    sortOrder: r.sort_order,
    kind: r.kind,
    status: r.status,
    active: r.active,
    plannedKm: r.planned_km,
    routeM: r.route_m,
    rider: r.rider_lat != null && r.rider_lon != null ? { lat: r.rider_lat, lon: r.rider_lon } : null,
    riderPrecision: r.rider_precision,
    parking: r.parking_lat != null && r.parking_lon != null ? { lat: r.parking_lat, lon: r.parking_lon } : null,
    parkingPrecision: r.parking_precision,
    maxStopMin: r.max_stop_min,
    fallbackStopId: r.fallback_stop_id,
    footpathNote: (r.footpath_note as string) ?? null,
    materials: (r.materials as Stop["materials"]) ?? [],
    tasks: (r.tasks as Stop["tasks"]) ?? [],
    accessNotes: (r.access_notes as string) ?? null,
    parkingRights: (r.parking_rights as string) ?? null,
    passNotes: (r.pass_notes as string) ?? null,
    closures: (r.closures as string) ?? null,
    routeOffsetM: (r.route_offset_m as number) ?? null,
    routeVersionId: (r.route_version_id as string) ?? null,
    plannedRiderEta: ms(r.planned_rider_eta as Date | null),
    plannedCrewEta: ms(r.planned_crew_eta as Date | null),
    riderEtaOverride: ms(r.rider_eta_override as Date | null),
    crewArrivedAt: ms(r.crew_arrived_at as Date | null),
    riderArrivedAt: ms(r.rider_arrived_at as Date | null),
    riderDepartedAt: ms(r.rider_departed_at as Date | null),
    isDemoPin: !!r.is_demo_pin,
    version: r.version as number,
    updatedAt: (r.updated_at as Date).getTime(),
  };
}

export async function listStops(db: Db, projectId: string): Promise<Stop[]> {
  const rows = await db.query<StopRow>(`select * from stops where project_id=$1 order by sort_order, planned_km`, [projectId]);
  return rows.map(mapStop);
}

/* ---------------------------- Geräte & Positionen ---------------------------- */
export interface Device {
  id: string;
  role: "rider" | "vehicle";
  label: string;
  personName: string | null;
  userId: string | null;
  source: "owntracks" | "traccar" | "browser" | "simulation" | "app";
  ingestUsername: string | null;
  tokenHint: string | null;
  trackingEnabled: boolean;
  revokedAt: number | null;
}
export async function listDevices(db: Db, projectId: string): Promise<Device[]> {
  const rows = await db.query<Record<string, unknown>>(`select * from devices where project_id=$1 order by role, created_at`, [projectId]);
  return rows.map((r) => ({
    id: r.id as string,
    role: r.role as Device["role"],
    label: r.label as string,
    personName: (r.person_name as string) ?? null,
    userId: (r.user_id as string) ?? null,
    source: r.source as Device["source"],
    ingestUsername: (r.ingest_username as string) ?? null,
    tokenHint: (r.token_hint as string) ?? null,
    trackingEnabled: r.tracking_enabled as boolean,
    revokedAt: ms(r.revoked_at as Date | null),
  }));
}

export interface LatestPosition {
  deviceId: string;
  lat: number;
  lon: number;
  deviceTime: number;
  receivedAt: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  batteryPct: number | null;
  source: string;
}
export async function latestPositions(db: Db, projectId: string): Promise<LatestPosition[]> {
  const rows = await db.query<Record<string, unknown>>(`select * from latest_device_positions where project_id=$1`, [projectId]);
  return rows.map((r) => ({
    deviceId: r.device_id as string,
    lat: r.lat as number,
    lon: r.lon as number,
    deviceTime: (r.device_time as Date).getTime(),
    receivedAt: (r.received_at as Date).getTime(),
    accuracyM: (r.accuracy_m as number) ?? null,
    speedMps: (r.speed_mps as number) ?? null,
    headingDeg: (r.heading_deg as number) ?? null,
    batteryPct: (r.battery_pct as number) ?? null,
    source: r.source as string,
  }));
}
