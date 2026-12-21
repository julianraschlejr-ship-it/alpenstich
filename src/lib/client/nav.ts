import type { Role } from "@/lib/core/permissions";
export const landingFor = (pid: string, role: Role) =>
  role === "rider" ? `/p/${pid}/fahrer` : role === "crew_driver" ? `/p/${pid}/fahrzeug` : role === "guest" ? `/p/${pid}/gast` : `/p/${pid}`;
