import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Öffentliche (nicht geheime) Kartenkonfiguration. Vektor-/Rasterkacheln werden vom Browser
 * direkt geladen; ein Kartenschlüssel ist daher technisch sichtbar und muss beim Anbieter
 * auf die eigene Domain beschränkt werden. Routing-Schlüssel bleiben serverseitig.
 */
export function GET() {
  const provider = process.env.MAP_PROVIDER ?? "swisstopo";
  const styles: Record<string, { light: string | null; dark: string | null; attribution: string }> = {
    swisstopo: {
      light: "https://vectortiles.geo.admin.ch/styles/ch.swisstopo.lightbasemap.vt/style.json",
      dark: null,
      attribution: "© swisstopo",
    },
    maptiler: {
      light: process.env.MAPTILER_KEY ? `https://api.maptiler.com/maps/streets-v2/style.json?key=${process.env.MAPTILER_KEY}` : null,
      dark: process.env.MAPTILER_KEY ? `https://api.maptiler.com/maps/streets-v2-dark/style.json?key=${process.env.MAPTILER_KEY}` : null,
      attribution: "© MapTiler © OpenStreetMap contributors",
    },
    custom: { light: process.env.MAP_STYLE_URL ?? null, dark: process.env.MAP_STYLE_URL_DARK ?? null, attribution: process.env.MAP_ATTRIBUTION ?? "" },
    none: { light: null, dark: null, attribution: "" },
  };
  const s = styles[provider] ?? styles.none;
  return NextResponse.json({ provider, ...s, demoEnabled: process.env.DEMO_ENABLED !== "false" });
}
