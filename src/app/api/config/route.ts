import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Öffentliche (nicht geheime) Kartenkonfiguration. Vektor-/Rasterkacheln werden vom Browser
 * direkt geladen; ein Kartenschlüssel ist daher technisch sichtbar und muss beim Anbieter
 * auf die eigene Domain beschränkt werden. Routing-Schlüssel bleiben serverseitig.
 */
/**
 * swisstopo Landeskarte als Rasterkacheln direkt vom offiziellen WMTS (geo.admin.ch, frei nutzbar,
 * CORS offen). Zuverlässiger als der Vektor-Stil und deckt die Strecke bis Genf ab.
 */
const swissRaster = (layer: string) => ({
  version: 8,
  sources: {
    swiss: {
      type: "raster",
      tiles: [`https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.jpeg`],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 18,
      attribution: '<a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noreferrer">© swisstopo</a>',
    },
  },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#e9ecef" } },
    { id: "swiss", type: "raster", source: "swiss" },
  ],
});

export function GET() {
  const provider = process.env.MAP_PROVIDER ?? "swisstopo";
  const styles: Record<string, { light: string | object | null; dark: string | object | null; attribution: string }> = {
    swisstopo: {
      light: swissRaster("ch.swisstopo.pixelkarte-farbe"),
      dark: swissRaster("ch.swisstopo.pixelkarte-grau"),
      attribution: "© swisstopo",
    },
    "swisstopo-vektor": {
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
