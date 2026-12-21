/// <reference types="geojson" />
/** Gemeinsamer Typ des Lage-Snapshots (Server → Client). */
import type { CrewAssessment, Eta } from "./eta";
import type { RouteStats } from "./gpx";
import type { Package, SectionNeed } from "./fuel";
import type { ProgressState } from "./progress";
import type { Permission, Role } from "./permissions";
import type { PinPrecision, StopKind, StopStatus } from "./stops";
import type { ProjectSettings } from "./settings";
import type { DeliveryState, MessageCode } from "./messages";
import type { LatLon } from "./geo";

export interface DevicePositionView {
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
export interface DeviceView {
  id: string;
  role: "rider" | "vehicle";
  label: string;
  personName: string | null;
  source: string;
  trackingEnabled: boolean;
  revoked: boolean;
  position: DevicePositionView | null;
  trail: Array<[number, number]>; // [lon, lat] letzte 30 min
}
export interface StopView {
  id: string;
  code: string;
  name: string;
  kind: StopKind;
  status: StopStatus;
  active: boolean;
  usable: boolean;
  sortOrder: number;
  plannedKm: number;
  m: number; // Renn-Distanz (m)
  mSource: "pin" | "plan";
  routeOffsetM: number | null;
  rider: LatLon | null;
  riderPrecision: PinPrecision;
  parking: LatLon | null;
  parkingPrecision: PinPrecision;
  estimatedPoint: LatLon | null; // nur Schätzung auf der GPX (kein Pin!)
  isDemoPin: boolean;
  footpathNote: string | null;
  accessNotes: string | null;
  parkingRights: string | null;
  passNotes: string | null;
  closures: string | null;
  maxStopMin: number;
  materials: Array<{ label: string; done: boolean }>;
  tasks: Array<{ label: string; done: boolean }>;
  fallbackStopId: string | null;
  plannedRiderEta: number | null;
  plannedCrewEta: number | null;
  riderEtaOverride: number | null;
  riderEta: Eta | null;
  riderEtaManual: boolean;
  crewArrivedAt: number | null;
  riderArrivedAt: number | null;
  riderDepartedAt: number | null;
  passed: boolean;
  version: number;
  country: "CH" | "FR";
}
export interface LegView {
  fromStopId: string | null;
  toStopId: string | null;
  ok: boolean;
  error: string | null;
  provider: string;
  coordinates: Array<[number, number]> | null;
  distanceM: number | null;
  durationS: number | null;
  trafficAware: boolean;
  isDemo: boolean;
  computedAt: number;
}
export interface MessageView {
  id: string;
  code: MessageCode;
  body: string | null;
  senderLabel: string;
  senderRole: string;
  senderUserId: string | null;
  stopId: string | null;
  createdAt: number;
  receivedAt: number;
  acks: Array<{ userId: string; name: string; at: number }>;
  delivery: DeliveryState;
}
export interface Warning {
  level: "info" | "warn" | "critical";
  text: string;
  key: string;
}
export interface HandoverView {
  id: string;
  stopId: string;
  label: string;
  productId: string | null;
  plannedQty: number;
  actualQty: number | null;
  carbsG: number;
  sodiumMg: number;
  fluidMl: number;
  confirmedAt: number | null;
}
export interface Snapshot {
  generatedAt: number;
  project: { id: string; name: string; isDemo: boolean; plannedStartAt: number | null; targetDurationS: number; settings: ProjectSettings };
  me: { id: string; displayName: string; role: Role; permissions: Permission[] };
  clock: { now: number; simulated: boolean; rate: number; running: boolean };
  route: null | {
    id: string;
    version: number;
    isDemo: boolean;
    filename: string;
    label: string | null;
    stats: RouteStats;
    display: GeoJSON.MultiLineString;
    profile: Array<[number, number]>;
    warnings: string[];
  };
  pois: Array<{ id: string; kind: string; name: string; note: string | null; lat: number; lon: number; m: number | null; severity: string; isDemo: boolean }>;
  stops: StopView[];
  devices: DeviceView[];
  progress: (ProgressState & { remainingM: number }) | null;
  race: {
    startedAt: number | null;
    elapsedS: number | null;
    movingS: number | null;
    standS: number | null;
    finishEta: Eta | null;
    deltaVsTargetS: number | null;
    paceRatio: number;
    paceCoveredM: number;
    nextPass: { name: string; inM: number; ele: number | null } | null;
    lastSafeSupport: { stopId: string | null; stopCode: string | null; gapM: number; fromM: number; toM: number } | null;
    country: "CH" | "FR";
    assumptions: string[];
  };
  next: null | {
    stopId: string;
    riderDistM: number; // entlang GPX
    riderAirM: number | null; // Luftlinie (gekennzeichnet)
    riderEta: Eta | null;
    car: {
      leg: LegView | null;
      remainingM: number | null; // auf der Autoroute
      airM: number | null;
      arrivedAt: number | null;
      assessment: CrewAssessment;
    };
    skipSuggestion: null | { reason: string; alternativeStopId: string | null; alternativeEta: Eta | null };
  };
  plannedLegs: LegView[];
  routing: { provider: string; trafficAware: boolean; isDemo: boolean; ok: boolean; error: string | null };
  fuel: null | {
    current: null | { fromStopId: string | null; toStopId: string; need: SectionNeed; handed: { carbsG: number; fluidMl: number; sodiumMg: number }; rangeOk: boolean; message: string | null };
    nextSection: null | { stopId: string; toStopId: string | null; need: SectionNeed; pack: Package };
    handovers: HandoverView[];
    inventory: Array<{ productId: string; name: string; unit: string; initial: number; handed: number; remaining: number }>;
    products: Array<{ id: string; name: string; kind: string; carbsG: number; sodiumMg: number; fluidMl: number; unit: string }>;
  };
  messages: MessageView[];
  warnings: Warning[];
  emergency: null | {
    riderLastFix: DevicePositionView | null;
    riderLastM: number | null;
    lastRadioAt: number | null;
    lastRadioBy: string | null;
    nextReachableStopId: string | null;
    prevReachableStopId: string | null;
    contacts: Array<{ name: string; role: string; phone: string | null }>;
    backup: { name: string; phone: string } | null;
    notes: string;
    country: "CH" | "FR";
  };
  audit: Array<{ at: number; actor: string | null; action: string; details: unknown }>;
}
