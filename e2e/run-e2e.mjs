/**
 * End-to-End-Test des entscheidenden Bedienablaufs (Demo-Modus), mit Playwright.
 *
 *   npm run build && npm start            (in einem zweiten Terminal)
 *   npm run test:e2e                      (BASE_URL=http://localhost:3000)
 *
 * Playwright wird aus node_modules oder global (NODE_PATH) geladen:
 *   npm i -D playwright && npx playwright install chromium
 * Screenshots: e2e/out/
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), "out");
fs.mkdirSync(OUT, { recursive: true });

const results = [];
let failed = false;
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`  ✓ ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    failed = true;
    try { const pg = (await browser.contexts()[0]?.pages())?.[0]; await pg?.screenshot({ path: `${OUT}/FAIL-${name.slice(0, 2).trim()}.png` }); } catch {}
    results.push({ name, ok: false, error: String(e?.message ?? e).split("\n")[0] });
    console.log(`  ✗ ${name}\n      ${String(e?.message ?? e).split("\n").slice(0, 3).join("\n      ")}`);
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const browser = await chromium.launch();
const H = { "x-alpenstich": "1" };

async function loginAs(ctx, role) {
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  const r = await page.request.post(`${BASE}/api/demo/login`, { data: { role }, headers: H });
  expect(r.ok(), `Demo-Login ${role} fehlgeschlagen: ${r.status()}`);
  return { page, pid: (await r.json()).projectId };
}
const demo = (page, a) => page.request.post(`${BASE}/api/demo/action`, { data: a, headers: H });
const state = async (page, pid) => (await page.request.get(`${BASE}/api/p/${pid}/state`)).json();

console.log(`E2E gegen ${BASE}`);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
let { page, pid } = await loginAs(ctx, "admin");

// Ausgangslage: Demo frisch, Simulation pausiert (deterministischer Ablauf)
{
  const r = await page.request.post(`${BASE}/api/demo/reset`, { headers: H, data: {} });
  expect(r.ok(), "Demo-Reset fehlgeschlagen");
  pid = (await r.json()).projectId;
  await demo(page, { kind: "advance", minutes: 20 });
  await demo(page, { kind: "run", running: false });
}

await step("1. Projekt öffnen (Login über Anmeldeseite, Command Center)", async () => {
  await page.goto(`${BASE}/login`);
  await page.click('[data-testid="demo-navigator"]');
  await page.waitForURL(/\/p\/[0-9a-f-]+$/, { timeout: 15000 });
  await page.waitForSelector('[data-testid="race-map"]');
  await page.screenshot({ path: `${OUT}/01-command-center.png` });
});

await step("2. Fahrer-GPX importieren (neue Version, Statistik & Höhenprofil)", async () => {
  // Original der aktiven Route laden und als leicht veränderte neue Datei hochladen
  const st = await state(page, pid);
  const orig = await (await page.request.get(`${BASE}/api/p/${pid}/routes/${st.route.id}/original`)).text();
  expect(orig.includes("<gpx"), "Original-GPX nicht abrufbar");
  const file = path.join(OUT, "import-test.gpx");
  fs.writeFileSync(file, orig.replace("<metadata>", `<metadata><desc>E2E ${Date.now()}</desc>`).replace(/<gpx([^>]*)>(?!<metadata)/, `<gpx$1><!-- E2E ${Date.now()} -->`));
  await page.goto(`${BASE}/p/${pid}/roadbook`);
  await page.click("text=Fahrer-GPX");
  await page.setInputFiles('[data-testid="gpx-input"]', file);
  await page.waitForFunction(() => document.body.innerText.includes("Version 2 importiert"), null, { timeout: 15000 });
  const total = await page.textContent('[data-testid="route-total"]');
  expect(/\d/.test(total ?? "") && total.includes("km"), `Streckenlänge fehlt: ${total}`);
  await page.screenshot({ path: `${OUT}/02-gpx-import.png` });
});

await step("3. Parkplatz-Pin und Fahrer-Treffpunkt getrennt setzen (S04) und bestätigen", async () => {
  await page.click(".tabs button:text-is(\"Stopps\")");
  await page.click("text=S04 Andermatt");
  await page.waitForSelector('[data-testid="stop-editor"]');
  const before = (await state(page, pid)).stops.find((s) => s.code === "S04");
  expect(before.status !== "confirmed", "S04 war schon bestätigt");
  expect(await page.isDisabled('[data-testid="stop-confirm"]'), "Bestätigen ohne Pins war möglich");
  // Pins in die Felder eintragen (Kartenklick-Modus ist ebenfalls vorhanden)
  const st = await state(page, pid);
  const est = before.estimatedPoint ?? st.stops.find((s) => s.code === "S03").rider; // Schätzpunkt auf der GPX
  await page.fill('[data-testid="f-riderLat"]', String(est.lat.toFixed(6)));
  await page.fill('[data-testid="f-riderLon"]', String(est.lon.toFixed(6)));
  await page.fill('[data-testid="f-parkLat"]', String((est.lat + 0.0012).toFixed(6)));
  await page.fill('[data-testid="f-parkLon"]', String((est.lon + 0.0008).toFixed(6)));
  await page.click('[data-testid="stop-save"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-confirm"]')?.hasAttribute("disabled"), null, { timeout: 10000 });
  await page.click('[data-testid="stop-confirm"]');
  await page.waitForTimeout(800);
  const after = (await state(page, pid)).stops.find((s) => s.code === "S04");
  expect(after.status === "confirmed", `S04 Status: ${after.status}`);
  expect(after.rider && after.parking && (after.rider.lat !== after.parking.lat), "Pins nicht getrennt gespeichert");
  await page.screenshot({ path: `${OUT}/03-stop-pins.png` });
});

await step("4. Tracker verbinden/simulieren: Fahrer und Auto LIVE", async () => {
  await demo(page, { kind: "run", running: true });
  await page.goto(`${BASE}/p/${pid}`);
  await page.waitForSelector('[data-testid="status-rider"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="status-rider"]')?.textContent?.includes("LIVE") && document.querySelector('[data-testid="status-vehicle"]')?.textContent?.includes("LIVE"), null, { timeout: 20000 });
});

await step("5. Beide Marker und beide Routen auf EINER Karte", async () => {
  await page.click(".map-ctrl .seg button >> nth=0");
  await page.waitForSelector('[data-testid="marker-rider"]');
  await page.waitForSelector('[data-testid="marker-vehicle"]');
  await page.waitForTimeout(1500);
  const counts = await page.evaluate(() => {
    const m = window.__raceMap;
    return { rider: m.querySourceFeatures("rider-route").length, car: m.querySourceFeatures("car-planned").length + m.querySourceFeatures("car-live").length };
  });
  expect(counts.rider > 0, "Fahrerroute fehlt auf der Karte");
  expect(counts.car > 0, "Autoroute fehlt auf der Karte");
  for (const sel of ["devcard-rider", "devcard-vehicle"]) {
    const t = await page.textContent(`[data-testid="${sel}"]`);
    expect(/(vor \d+ (Sekunden|Min)|gerade eben)/.test(t), `${sel}: Alter der Position fehlt (${t})`);
    expect(/±\d+ m/.test(t), `${sel}: Genauigkeit fehlt`);
  }
  await page.screenshot({ path: `${OUT}/05-one-map-both.png` });
});

await step("6. Navigation zum Parkplatz öffnen (Fahrzeugansicht, Deep Link)", async () => {
  const c2 = await browser.newContext({ ...devices["iPhone 13"] });
  const { page: p2 } = await loginAs(c2, "crew_driver");
  await p2.goto(`${BASE}/p/${pid}/fahrzeug`);
  await p2.waitForSelector('[data-testid="vehicle-nav"]');
  const href = await p2.getAttribute('[data-testid="vehicle-nav"]', "href");
  const st = await state(p2, pid);
  const target = st.stops.find((s) => s.id === st.next.stopId);
  expect(href.includes("google.com/maps/dir") && href.includes(target.parking.lat.toFixed(5).slice(0, 6)), `Link zeigt nicht auf Parkplatz: ${href}`);
  await p2.screenshot({ path: `${OUT}/06-vehicle-phone.png`, fullPage: true });
  await c2.close();
});

await step("7. ETA und Crew-Puffer prüfen", async () => {
  await page.waitForSelector('[data-testid="crew-buffer"]');
  const t = await page.textContent('[data-testid="crew-buffer"]');
  expect(/min/.test(t) && /(voraus|knapp|zu spät)/i.test(t), `Puffer unklar: ${t}`);
  const st = await state(page, pid);
  expect(st.next.riderEta && st.next.riderEta.low <= st.next.riderEta.mid && st.next.riderEta.mid <= st.next.riderEta.high, "ETA-Spanne fehlt");
});

await step("8. Stopp abschliessen und Übergabe abhaken", async () => {
  await demo(page, { kind: "run", running: false });
  await page.getByRole("button", { name: "Verpflegung", exact: true }).click();
  await page.click('[data-testid="prepare-handover"]');
  await page.waitForSelector('[data-testid="handover-check"]', { timeout: 10000 });
  await page.locator('[data-testid="handover-check"]').first().click();
  await page.waitForSelector('[data-testid="handovers"] .badge.ok', { timeout: 10000 }); // "übergeben"
  await page.screenshot({ path: `${OUT}/08a-handover.png` });
  const st0 = await state(page, pid);
  const cur = st0.next.stopId;
  await page.getByRole("button", { name: "Einsatz", exact: true }).click();
  await page.click('[data-testid="complete-stop"]');
  await page.waitForTimeout(1200);
  const st = await state(page, pid);
  expect(st.stops.find((s) => s.id === cur).status === "done", "Stopp nicht abgeschlossen");
  await page.screenshot({ path: `${OUT}/08-stop-done.png` });
});

await step("9. Nächsten Stopp auslassen → Neuplanung", async () => {
  const st0 = await state(page, pid);
  const skipped = st0.stops.find((s) => s.id === st0.next.stopId);
  await page.click('[data-testid="skip-stop"]');
  await page.waitForTimeout(1500);
  const st = await state(page, pid);
  const nx = st.stops.find((s) => s.id === st.next.stopId);
  expect(st.stops.find((s) => s.id === skipped.id).status === "skipped", "nicht ausgelassen");
  expect(nx && nx.id !== skipped.id, "nächster Stopp nicht neu bestimmt");
  expect(st.messages.some((m) => m.code === "MISSED" && m.body.includes(skipped.code)), "MISSED-Nachricht fehlt");
  await page.screenshot({ path: `${OUT}/09-skip.png` });
});

await step("10. GPS-Ausfall simulieren → Marker als veraltet markiert", async () => {
  await demo(page, { kind: "rider_gap", minutes: 12 });
  await demo(page, { kind: "advance", minutes: 6 });
  await page.waitForFunction(() => /VERZÖGERT|OFFLINE/.test(document.querySelector('[data-testid="status-rider"]')?.textContent ?? ""), null, { timeout: 20000 });
  const cls = await page.getAttribute('[data-testid="marker-rider"]', "class");
  expect(cls.includes("stale"), "Marker nicht als veraltet dargestellt");
  await page.screenshot({ path: `${OUT}/10-gps-outage.png` });
});

// Zusätzliche Ansichten für die Dokumentation
await step("Screenshots: Tablet, Handy (Fahrer), breiter Bildschirm, Dunkelmodus", async () => {
  await demo(page, { kind: "advance", minutes: 15 });
  const tab = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const t = await loginAs(tab, "navigator");
  await t.page.goto(`${BASE}/p/${pid}`);
  await t.page.waitForSelector('[data-testid="marker-rider"]');
  await t.page.waitForTimeout(2500);
  await t.page.screenshot({ path: `${OUT}/tablet-command-center.png` });
  await tab.close();
  const ph = await browser.newContext({ ...devices["iPhone 13"] });
  const r = await loginAs(ph, "rider");
  await r.page.goto(`${BASE}/p/${pid}/fahrer`);
  await r.page.waitForTimeout(2000);
  await r.page.screenshot({ path: `${OUT}/phone-rider.png`, fullPage: true });
  await ph.close();
  const wide = await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: "dark" });
  const w = await loginAs(wide, "navigator");
  await w.page.addInitScript(() => localStorage.setItem("alpenstich.theme", "dark"));
  await w.page.goto(`${BASE}/p/${pid}`);
  await w.page.waitForSelector('[data-testid="marker-rider"]');
  await w.page.waitForTimeout(2500);
  await w.page.screenshot({ path: `${OUT}/wide-dark-command-center.png` });
  await wide.close();
});

await demo(page, { kind: "run", running: true });
await browser.close();
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
console.log(failed ? "\nE2E: FEHLGESCHLAGEN" : `\nE2E: alle ${results.length} Schritte bestanden`);
process.exit(failed ? 1 : 0);
