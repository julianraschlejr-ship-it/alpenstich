import { DEFAULT_RIDER_PARAMS, type RiderParams } from "./eta";
import { DEFAULT_TARGETS, type SectionTargets } from "./fuel";
import { DEFAULT_THRESHOLDS, type Thresholds } from "./tracking";

export interface ProjectSettings {
  thresholds: Thresholds;
  prepMin: number; // Zeit zum Parkieren und Vorbereiten
  okBufferMin: number; // ab diesem Puffer gilt "rechtzeitig voraus"
  defaultStopMin: number; // normale Stopdauer (2–4 min)
  longGapKm: number; // "langer Abschnitt" ohne Support
  rider: RiderParams;
  fuel: SectionTargets;
  backupContact: { name: string; phone: string } | null;
  emergencyNotes: string;
  borderKm: number | null; // ab hier Frankreich (für Notrufhinweis)
}

export const DEFAULT_SETTINGS: ProjectSettings = {
  thresholds: DEFAULT_THRESHOLDS,
  prepMin: 15,
  okBufferMin: 10,
  defaultStopMin: 3,
  longGapKm: 60,
  rider: DEFAULT_RIDER_PARAMS,
  fuel: DEFAULT_TARGETS,
  backupContact: null,
  emergencyNotes: "",
  borderKm: null,
};

export function mergeSettings(raw: unknown): ProjectSettings {
  const r = (raw ?? {}) as Partial<ProjectSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...r,
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(r.thresholds ?? {}) },
    rider: { ...DEFAULT_SETTINGS.rider, ...(r.rider ?? {}) },
    fuel: { ...DEFAULT_SETTINGS.fuel, ...(r.fuel ?? {}) },
  };
}
