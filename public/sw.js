/* Alpenstich Service Worker – Offline-Schale + zuletzt geladene Lage.
 * Keine Hintergrund-Ortung (das leisten Browser nicht zuverlässig) – dafür OwnTracks/Traccar.
 * Kartenkacheln werden NICHT gecacht (Anbieterregeln), ausser der Anbieter erlaubt es ausdrücklich. */
const SHELL = "alpenstich-shell-v1";
const DATA = "alpenstich-data-v1";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/", "/login", "/manifest.webmanifest", "/icon.svg"]).catch(() => {})));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA].includes(k)).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // fremde Kacheln/Styles nicht anfassen
  if (url.pathname.includes("/stream") || url.pathname.startsWith("/api/ingest")) return;
  const isApi = url.pathname.startsWith("/api/");
  if (isApi && !/\/api\/(p\/[^/]+\/(state|routes|devices)|config|auth\/me)/.test(url.pathname)) return;
  // Netzwerk zuerst, bei Ausfall Cache (Daten tragen ihren eigenen Zeitstempel)
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (isApi || req.mode === "navigate" || url.pathname.startsWith("/_next/static/"))) {
          const copy = res.clone();
          caches.open(isApi ? DATA : SHELL).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || (req.mode === "navigate" ? caches.match("/") : Response.error()))),
  );
});
