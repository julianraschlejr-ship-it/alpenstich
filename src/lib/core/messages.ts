export type MessageCode = "ETA20" | "FOOD" | "MECH" | "COLD" | "HOT" | "STOP" | "MISSED" | "SOS" | "TEXT" | "OK";

export const MESSAGE_TEMPLATES: Record<MessageCode, { radio: string; meaning: string; severity: "info" | "warn" | "critical" }> = {
  ETA20: { radio: "ETA 20 Sx", meaning: "Fahrer in ungefähr 20 Minuten am Stopp", severity: "info" },
  FOOD: { radio: "Wasser+Food", meaning: "normaler Verpflegungsstopp", severity: "info" },
  MECH: { radio: "Mechanic", meaning: "Defekt – Werkzeug bereitstellen", severity: "warn" },
  COLD: { radio: "Cold", meaning: "warme/trockene Kleidung bereitstellen", severity: "warn" },
  HOT: { radio: "Hot", meaning: "Schatten/Kühlung bereitstellen", severity: "warn" },
  STOP: { radio: "STOP", meaning: "Fahrer sicher angehalten – Crew soll Kontakt aufnehmen", severity: "warn" },
  MISSED: { radio: "MISSED Sx", meaning: "Stopp verpasst – nächster bestätigter Fallback", severity: "warn" },
  SOS: { radio: "SOS", meaning: "Notlage – sofort Funk/Telefon, ggf. Notruf 144/112", severity: "critical" },
  OK: { radio: "OK", meaning: "verstanden / alles in Ordnung", severity: "info" },
  TEXT: { radio: "—", meaning: "Freitext", severity: "info" },
};

/**
 * Zustellstatus – ehrlich:
 *  lokal       nur auf diesem Gerät, noch NICHT beim Server (offline/Fehler)
 *  gesendet    vom Server angenommen (received_at gesetzt), noch niemand hat bestätigt
 *  bestätigt   mindestens eine andere Person hat die Nachricht quittiert
 */
export type DeliveryState = "lokal" | "gesendet" | "bestätigt";

export function deliveryState(m: { receivedAt: number | null; acks: Array<{ userId: string }>; senderUserId: string }): DeliveryState {
  if (m.receivedAt == null) return "lokal";
  if (m.acks.some((a) => a.userId !== m.senderUserId)) return "bestätigt";
  return "gesendet";
}

export const DELIVERY_LABEL: Record<DeliveryState, string> = {
  lokal: "nicht zugestellt (lokal gespeichert)",
  gesendet: "beim Server – noch nicht quittiert",
  bestätigt: "quittiert",
};
