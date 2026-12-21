// Baut die statische Vorschau nach preview/dist: node preview/build.mjs [schrittMinuten]
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const dist = path.join(root, "preview", "dist");
const shims = path.join(root, "preview", "shims");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [path.join(root, "preview", "main.tsx")],
  bundle: true,
  format: "esm",
  outfile: path.join(dist, "main.js"),
  jsx: "automatic",
  target: "es2022",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".css": "css" },
  alias: {
    "@/lib/client/useSnapshot": path.join(shims, "useSnapshot.ts"),
    "@/lib/client/api": path.join(shims, "api.ts"),
    "@/components/DemoPanel": path.join(shims, "empty.tsx"),
    "@/components/BrowserTracking": path.join(shims, "empty.tsx"),
    "next/dynamic": path.join(shims, "next-dynamic.tsx"),
    "next/link": path.join(shims, "next-link.tsx"),
    "next/navigation": path.join(shims, "next-navigation.ts"),
    "@": path.join(root, "src"),
  },
  logLevel: "warning",
});
fs.copyFileSync(path.join(root, "preview", "index.html"), path.join(dist, "index.html"));
fs.copyFileSync(path.join(root, "node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs"), path.join(dist, "maplibre-gl-worker.js"));
// Optional: echte Fahrer-GPX (PREVIEW_GPX) und vorab geladene Kartenkacheln (PREVIEW_TILES, aus preview/tiles.mjs)
execFileSync("npx", ["tsx", path.join(root, "preview", "frames.ts"), dist, process.argv[2] ?? "3", process.env.PREVIEW_GPX ?? ""], { cwd: root, stdio: "inherit" });
if (process.env.PREVIEW_TILES) fs.cpSync(path.join(process.env.PREVIEW_TILES, "tiles"), path.join(dist, "tiles"), { recursive: true }); // aus preview/tiles.py
for (const f of fs.readdirSync(dist)) console.log(f.padEnd(28), (fs.statSync(path.join(dist, f)).size / 1e6).toFixed(2), "MB");
