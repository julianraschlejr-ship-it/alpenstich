// Kopiert den MapLibre-Worker nach public/, da Bundler die Worker-URL nicht zuverlässig auflösen.
import fs from "node:fs";
import path from "node:path";
const src = path.join("node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs");
if (fs.existsSync(src)) {
  fs.mkdirSync("public/vendor", { recursive: true });
  fs.copyFileSync(src, "public/vendor/maplibre-gl-worker.mjs");
  console.log("MapLibre-Worker kopiert.");
}
