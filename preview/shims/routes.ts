import type { View } from "./player";
/** Wandelt App-Pfade (/p/<id>/fahrer) in Vorschau-Ansichten (#fahrer) um. */
export function viewOf(href: string): View {
  const m = href.match(/^\/p\/[^/]+\/?([a-z]*)/);
  const v = m?.[1] ?? "";
  if (v === "") return "zentrale";
  return (["fahrer", "fahrzeug", "roadbook", "notfall", "verwaltung"].includes(v) ? v : "zentrale") as View;
}
export function pathOf(v: View, pid: string) {
  return v === "zentrale" ? `/p/${pid}` : `/p/${pid}/${v}`;
}
