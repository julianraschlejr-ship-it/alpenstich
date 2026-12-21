# Testergebnisse

Stand: 21.12.2026, Entwicklungsumgebung (Linux, Node 22).

## Zusammenfassung

| Prüfung | Ergebnis |
|---|---|
| `npm run typecheck` (TypeScript strict) | bestanden |
| `npm test` mit eingebetteter PostgreSQL (PGlite, In-Memory) | **42 / 42 bestanden** |
| `npm test` gegen PostgreSQL 16 + PostGIS 3.4 (Docker, `DATABASE_URL`) | **42 / 42 bestanden** |
| `npm run build` (Next.js Produktionsbuild) | bestanden |
| `npm run test:e2e` (Playwright, Chromium, 10-Schritte-Ablauf + Ansichten) | **11 / 11 Schritte bestanden** |
| Migrationen auf PGlite und PostGIS | bestanden (PostGIS-Spalten/Indizes nur mit PostGIS) |
| Docker-Image | nicht gebaut: in der Entwicklungsumgebung hatten Container keinen Paketzugriff |

Hinweis: In der Testumgebung waren die swisstopo-Kacheln nicht erreichbar (Netzwerksperre der
Sandbox). Die Karte zeigt dann – wie vorgesehen – Routen, Pins und Positionen auf neutralem
Hintergrund mit dem Hinweis „Basiskarte nicht verfügbar“. Auf einem normalen Server mit
Internetzugang erscheint die swisstopo-Basiskarte.

## Bedienablauf (E2E, `e2e/run-e2e.mjs`)

| # | Schritt | Ergebnis | Screenshot |
|---|---|---|---|
| 1 | Projekt öffnen (Login über Anmeldeseite) | ✓ | `screenshots/01-command-center.png` |
| 2 | Fahrer-GPX importieren (neue Version, Länge, Höhenprofil) | ✓ | `screenshots/02-gpx-import.png` |
| 3 | Parkplatz-Pin und Fahrer-Treffpunkt **getrennt** setzen (S04), erst dann bestätigbar | ✓ | `screenshots/03-stop-pins.png` |
| 4 | Tracker (simuliert) verbinden: Fahrer und Auto LIVE | ✓ | – |
| 5 | Beide Marker und **beide Routen** auf **einer** Karte, Gerätekarten mit Alter und Genauigkeit | ✓ | `screenshots/05-one-map-both.png` |
| 6 | Navigation zum Parkplatz öffnen (Fahrzeugansicht Handy, Deep Link auf Parkplatz-Pin) | ✓ | `screenshots/06-vehicle-phone.png` |
| 7 | ETA-Spanne und Crew-Puffer prüfen | ✓ | – |
| 8 | Übergabe abhaken, Stopp abschliessen | ✓ | `screenshots/08a-handover.png` |
| 9 | Nächsten Stopp auslassen → nächster Stopp neu, `MISSED`-Nachricht | ✓ | `screenshots/09-skip.png` |
| 10 | GPS-Ausfall simulieren → Status OFFLINE, Marker als veraltet | ✓ | `screenshots/10-gps-outage.png` |
| + | Tablet, Handy (Fahrer), 1920 px Dunkelmodus mit Roadbook-Spalte | ✓ | `screenshots/tablet-command-center.png`, `phone-rider.png`, `wide-dark-command-center.png` |

## Einzeltests (Vitest)

- ✓ tests/core.test.ts > GPX-Import > liest Tracks, Höhen und erzeugt ein Höhenprofil
- ✓ tests/core.test.ts > GPX-Import > verbindet mehrere Segmente NICHT mit einer Geraden, sondern weist die Lücke aus
- ✓ tests/core.test.ts > GPX-Import > liest Wegpunkte und <rte> als Fallback
- ✓ tests/core.test.ts > GPX-Import > lehnt kaputte Dateien mit verständlichem Fehlercode ab
- ✓ tests/core.test.ts > Fortschritt entlang GPX (Map-Matching) > Distanz entlang Route ≠ Luftlinie (Schleife)
- ✓ tests/core.test.ts > Fortschritt entlang GPX (Map-Matching) > bleibt bei parallelem Rückweg auf dem richtigen Abschnitt (kein Sprung)
- ✓ tests/core.test.ts > Fortschritt entlang GPX (Map-Matching) > ignoriert einzelne Ausreisser und friert bei schlechter Genauigkeit ein
- ✓ tests/core.test.ts > Fortschritt entlang GPX (Map-Matching) > Spätere Nachträge (ältere Zeit) verändern den Fortschritt nicht
- ✓ tests/core.test.ts > Fortschritt entlang GPX (Map-Matching) > schlägt nach mehreren konsistenten Abweichungen nur einen Resync vor
- ✓ tests/core.test.ts > GPS-Meldungen: Verspätung, Duplikate, Sprünge, Status > verspätete Meldung wird historisch einsortiert, verschiebt aber 'jetzt' nicht zurück
- ✓ tests/core.test.ts > GPS-Meldungen: Verspätung, Duplikate, Sprünge, Status > Nachtrag aus einem Funkloch (> 10 min alt) wird als backfill markiert
- ✓ tests/core.test.ts > GPS-Meldungen: Verspätung, Duplikate, Sprünge, Status > Duplikate und ungültige Koordinaten werden verworfen
- ✓ tests/core.test.ts > GPS-Meldungen: Verspätung, Duplikate, Sprünge, Status > unrealistischer Sprung wird verworfen; Gerätezeit in der Zukunft wird korrigiert
- ✓ tests/core.test.ts > GPS-Meldungen: Verspätung, Duplikate, Sprünge, Status > Live-Status: LIVE ≤ 2 min, VERZÖGERT ≤ 5 min, danach OFFLINE (konfigurierbar)
- ✓ tests/core.test.ts > ETA und Crew-Puffer > berücksichtigt Höhenmeter (kein naiver Schnitt) und liefert eine Spannweite
- ✓ tests/core.test.ts > ETA und Crew-Puffer > Unsicherheit wächst mit der Distanz, Ermüdung und Pausen verlängern
- ✓ tests/core.test.ts > ETA und Crew-Puffer > ETA aktualisiert sich mit neuem Fortschritt und Kalibrierung
- ✓ tests/core.test.ts > ETA und Crew-Puffer > Crew-Puffer: voraus / knapp / zu spät inkl. 15 min Vorbereitung
- ✓ tests/core.test.ts > Verpflegung > Beispiel 2,5 h → 2 Flaschen, 2 PH 1000, 1 PF 90, 1 PF 30 = 210 g / 1,5 l / 1000 mg
- ✓ tests/core.test.ts > Verpflegung > rechnet bei geänderter Abschnittsdauer neu und warnt bei zu wenig Flaschen am Rad
- ✓ tests/core.test.ts > Stopps: bestätigen, nächster Stopp, auslassen > ohne Parkpin ODER Fahrer-Treffpunkt nicht bestätigbar
- ✓ tests/core.test.ts > Stopps: bestätigen, nächster Stopp, auslassen > ausgelassener Stopp: nächster Stopp und Alternative werden neu bestimmt
- ✓ tests/core.test.ts > Berechtigungen, Nachrichten, Zeitzone > Gast sieht nur die Live-Karte – keine sensiblen Daten, keine Historie
- ✓ tests/core.test.ts > Berechtigungen, Nachrichten, Zeitzone > Standort nur für das eigene, nicht widerrufene Gerät melden
- ✓ tests/core.test.ts > Berechtigungen, Nachrichten, Zeitzone > Zustellstatus: lokal → gesendet → quittiert (nur durch andere Person)
- ✓ tests/core.test.ts > Berechtigungen, Nachrichten, Zeitzone > Europe/Zurich, Mitternacht und Sommerzeit
- ✓ tests/server.test.ts > GPX-Import (Datenbank) > speichert Original unverändert, erkennt Duplikate und versioniert
- ✓ tests/server.test.ts > GPX-Import (Datenbank) > lehnt ungültige Dateien mit 422 ab
- ✓ tests/server.test.ts > Stopps, Pins und Autoroute > Stopp ohne Pins kann nicht bestätigt werden; mit beiden Pins schon
- ✓ tests/server.test.ts > Stopps, Pins und Autoroute > veralteter Bearbeitungsstand führt zu Konflikt statt stillem Überschreiben
- ✓ tests/server.test.ts > Stopps, Pins und Autoroute > Autoroute wird NIE aus der Fahrer-GPX abgeleitet; ohne Routingdienst keine erfundene Fahrzeit
- ✓ tests/server.test.ts > Live-Tracking, Nachträge und Lagebild > Geräte-Token werden nur gehasht gespeichert
- ✓ tests/server.test.ts > Live-Tracking, Nachträge und Lagebild > OwnTracks-Endpunkt: falsches Token 401, richtiges Token speichert die Position
- ✓ tests/server.test.ts > Live-Tracking, Nachträge und Lagebild > verspätete Funkloch-Daten werden historisch einsortiert, 'jetzt' bleibt
- ✓ tests/server.test.ts > Live-Tracking, Nachträge und Lagebild > Lagebild: beide Positionen, Distanz entlang GPX ≠ Luftlinie, ETA vorhanden
- ✓ tests/server.test.ts > Live-Tracking, Nachträge und Lagebild > Stopp auslassen: nächster Stopp springt, MISSED-Nachricht nennt Alternative
- ✓ tests/server.test.ts > Live-Tracking, Nachträge und Lagebild > Gerät stoppen → kein Live-Status; widerrufenes Token wird abgewiesen
- ✓ tests/server.test.ts > Zugriffskontrolle auf Standortdaten (API) > ohne Anmeldung 401, Nicht-Mitglied 403, Mitglied 200
- ✓ tests/server.test.ts > Zugriffskontrolle auf Standortdaten (API) > verändernde Anfragen ohne CSRF-Header werden abgelehnt; Rollenrechte greifen
- ✓ tests/server.test.ts > Zugriffskontrolle auf Standortdaten (API) > Gast-Link: zeitlich begrenzt, ohne Kontakte, Nachrichten und Notizen
- ✓ tests/server.test.ts > Nachrichten > idempotent (Offline-Wiederholung) und Zustellstatus über Quittung
- ✓ tests/server.test.ts > Routenwechsel > neue Version aktivieren lässt die Historie unverändert
