/**
 * Vorschau mit der echten Fahrer-GPX: Orte an der Route (Ortszentren, keine Treffpunkte).
 * Die km werden beim Erzeugen per Projektion auf die GPX bestimmt. Pins, Parkplätze,
 * Gefahrenstellen, Positionen und Autostrecke bleiben FIKTIV.
 * Die GPX selbst liegt nicht im Repository (Pfad als Argument).
 */
import type { DemoRouteOverride } from "../src/lib/demo/seed";

export function realRouteOverride(gpx: string): DemoRouteOverride {
  return {
    gpx,
    fileName: "Fahrer-Route.gpx",
    label: "Echte Fahrer-GPX (Vorschau)",
    candidates: [
      { code: "S01", name: "Davos", lat: 46.7958, lon: 9.8207, kind: "planned" },
      { code: "S02", name: "Thusis", lat: 46.697, lon: 9.44, kind: "planned" },
      { code: "S03", name: "Ilanz", lat: 46.773, lon: 9.205, kind: "planned" },
      { code: "S04", name: "Andermatt", lat: 46.635, lon: 8.594, kind: "planned" },
      { code: "S05", name: "Grimselpass", lat: 46.561, lon: 8.337, kind: "planned" },
      { code: "S06", name: "Brienz", lat: 46.755, lon: 8.035, kind: "planned" },
      { code: "S07", name: "Jaun", lat: 46.611, lon: 7.275, kind: "planned" },
      { code: "S08", name: "Châtel-St-Denis", lat: 46.5269, lon: 6.9006, kind: "planned" },
      { code: "S09", name: "Morges", lat: 46.511, lon: 6.498, kind: "planned" },
      { code: "F-SUS", name: "Susch", lat: 46.7505, lon: 10.0795, kind: "fallback" },
      { code: "F-DIS", name: "Disentis", lat: 46.703, lon: 8.853, kind: "fallback" },
      { code: "F-SPI", name: "Spiez", lat: 46.688, lon: 7.68, kind: "fallback" },
      { code: "F-BUL", name: "Bulle", lat: 46.619, lon: 7.057, kind: "fallback" },
      { code: "F-NYO", name: "Nyon", lat: 46.383, lon: 6.239, kind: "fallback" },
    ],
    withoutPins: "S04",
    // km = höchster Punkt der GPX am jeweiligen Pass
    passes: [
      { name: "Flüelapass", km: 51.0 },
      { name: "Oberalppass", km: 197.7 },
      { name: "Furkapass", km: 228.3 },
      { name: "Grimselpass", km: 244.1 },
      { name: "Jaunpass", km: 360.3 },
    ],
    hazards: [
      { name: "Abfahrt mit Kehren (DEMO)", km: 56, sev: "warn" },
      { name: "Tunnel, Licht einschalten (DEMO)", km: 205, sev: "warn" },
      { name: "Baustelle Ampel (DEMO)", km: 330, sev: "info" },
      { name: "Grenze CH → FR (ca., aus groben Kartendaten)", km: 515.3, sev: "info", kind: "border" },
    ],
    borderKm: 515.3,
  };
}
