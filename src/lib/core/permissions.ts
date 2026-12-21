export type Role = "admin" | "navigator" | "crew_driver" | "rider" | "guest";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Admin / Projektleitung",
  navigator: "Crew-Navigator",
  crew_driver: "Crew-Fahrer",
  rider: "Radfahrer",
  guest: "Gast (nur Live-Karte)",
};

export type Permission =
  | "project.read"
  | "map.live" // Live-Positionen sehen
  | "map.history" // Standorthistorie
  | "sensitive.read" // Kontakte, Notizen, Parkrecht, Nachrichten, Verpflegung
  | "route.manage"
  | "stops.edit"
  | "stops.operate" // ankommen, abschliessen, überspringen
  | "material.confirm"
  | "messages.read"
  | "messages.send"
  | "progress.override"
  | "eta.override"
  | "tracking.self" // eigenes Gerät per Browser teilen / starten / stoppen
  | "devices.manage"
  | "members.manage"
  | "data.export"
  | "data.delete"
  | "demo.control";

const ALL: Permission[] = [
  "project.read",
  "map.live",
  "map.history",
  "sensitive.read",
  "route.manage",
  "stops.edit",
  "stops.operate",
  "material.confirm",
  "messages.read",
  "messages.send",
  "progress.override",
  "eta.override",
  "tracking.self",
  "devices.manage",
  "members.manage",
  "data.export",
  "data.delete",
  "demo.control",
];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  admin: new Set(ALL),
  navigator: new Set<Permission>([
    "project.read",
    "map.live",
    "map.history",
    "sensitive.read",
    "route.manage",
    "stops.edit",
    "stops.operate",
    "material.confirm",
    "messages.read",
    "messages.send",
    "progress.override",
    "eta.override",
    "tracking.self",
    "data.export",
    "demo.control",
  ]),
  crew_driver: new Set<Permission>([
    "project.read",
    "map.live",
    "sensitive.read",
    "stops.operate",
    "material.confirm",
    "messages.read",
    "messages.send",
    "tracking.self",
    "demo.control",
  ]),
  rider: new Set<Permission>(["project.read", "map.live", "sensitive.read", "messages.read", "messages.send", "tracking.self", "demo.control"]),
  guest: new Set<Permission>(["project.read", "map.live"]),
};

export function can(role: Role | null | undefined, p: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role].has(p);
}

/** Eine Mitgliedschaft mit Ablaufzeit (Gäste) gilt nach Ablauf nicht mehr. */
export function membershipActive(m: { expiresAt: number | null; revokedAt?: number | null }, now: number) {
  if (m.revokedAt != null) return false;
  return m.expiresAt == null || m.expiresAt > now;
}

/** Darf eine Rolle per Browser für ein Gerät Standort melden? Nur das eigene, zugewiesene Gerät. */
export function canReportForDevice(
  role: Role,
  userId: string,
  device: { userId: string | null; role: "rider" | "vehicle"; revokedAt: number | null; trackingEnabled: boolean },
) {
  if (!can(role, "tracking.self")) return false;
  if (device.revokedAt != null) return false;
  return device.userId === userId;
}
