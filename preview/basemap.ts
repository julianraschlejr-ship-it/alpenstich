/**
 * Hintergrundkarte der Vorschau: swisstopo-Kacheln, die beim Bauen entlang der Route
 * heruntergeladen und in Sammelbilder (tiles/a<n>.jpg, je bis 4×4 Kacheln à 512 px) gepackt wurden.
 * Ein eigenes Protokoll (pvtile://) schneidet die Kachel aus dem Sammelbild, sonst eine leere Kachel.
 */
import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";

type Index = { attribution: string; tileSize: number; minzoom: number; maxzoom: number; atlases: number; tiles: Record<string, [number, number, number]> };

// 1×1 transparentes PNG für Kacheln ausserhalb des geladenen Korridors
const EMPTY = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII="), (c) => c.charCodeAt(0)).buffer;

function style(ix: Index, dark: boolean): StyleSpecification {
  const paint = dark ? { "raster-brightness-max": 0.5, "raster-saturation": -0.4, "raster-contrast": 0.1 } : { "raster-opacity": 0.85 };
  return {
    version: 8,
    sources: {
      // Übersicht (z6–11, breiter Korridor) wird beim Hineinzoomen vergrössert und füllt Lücken
      base: { type: "raster", tiles: ["pvtile://{z}/{x}/{y}"], tileSize: ix.tileSize, minzoom: ix.minzoom, maxzoom: 10 },
      // Detail (schmaler Korridor entlang der Route)
      detail: { type: "raster", tiles: ["pvtile://{z}/{x}/{y}"], tileSize: ix.tileSize, minzoom: 11, maxzoom: ix.maxzoom },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": dark ? "#1b222b" : "#e9ecef" } },
      { id: "st-base", type: "raster", source: "base", paint },
      { id: "st-detail", type: "raster", source: "detail", minzoom: 11.5, paint },
    ],
  };
}

export async function previewMapConfig() {
  const none = { light: null, dark: null, attribution: "", provider: "none" };
  let ix: Index;
  try {
    const r = await fetch("tiles/index.json");
    if (!r.ok) return none;
    ix = await r.json();
  } catch {
    return none;
  }
  const atlases = new Map<number, Promise<ImageBitmap>>();
  const atlas = (n: number) => {
    let p = atlases.get(n);
    if (!p) {
      p = fetch(`tiles/a${n}.jpg`)
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.blob();
        })
        .then((b) => createImageBitmap(b));
      p.catch(() => atlases.delete(n));
      atlases.set(n, p);
    }
    return p;
  };
  const T = ix.tileSize;
  maplibregl.addProtocol("pvtile", async (params) => {
    const e = ix.tiles[params.url.replace("pvtile://", "")];
    if (!e) return { data: EMPTY.slice(0) };
    try {
      const bmp = await atlas(e[0]);
      const c = new OffscreenCanvas(T, T);
      c.getContext("2d")!.drawImage(bmp, e[1] * T, e[2] * T, T, T, 0, 0, T, T);
      const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.92 });
      return { data: await blob.arrayBuffer() };
    } catch {
      return { data: EMPTY.slice(0) };
    }
  });
  return { light: style(ix, false), dark: style(ix, true), attribution: ix.attribution, provider: "swisstopo (Vorschau, eingebettet)" };
}
