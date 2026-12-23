# PROJEKT ALPENSTICH — RACE CONTROL

Private Einsatzleitung für eine Langdistanz-Velofahrt Martina (Engadin) → Genf/Frankreich
(~529 km, ~7 600–7 800 Hm, Ziel ~20 h) mit einem Fahrer und einem Begleitauto.

**Kernfunktion:** Eine Crew-Karte zeigt gleichzeitig Fahrerroute (GPX), Autoroute (separat
geroutet), Live-Position Fahrer, Live-Position Auto sowie Stopps, Fallbacks und Gefahrenstellen –
mit Zeit, Alter, Genauigkeit, Tempo, Akku und Status LIVE / VERZÖGERT / OFFLINE / UNBEKANNT.

![Command Center](docs/screenshots/05-one-map-both.png)

## Echt betreiben (am einfachsten)

Schritt-für-Schritt ohne Befehle: **[docs/RAILWAY.md](docs/RAILWAY.md)** (Railway, App + Datenbank,
Ersteinrichtung im Browser unter `/setup` mit `SETUP_TOKEN`).

## Schnellstart (lokal, Demo-Modus)

Voraussetzung: Node.js 22 (oder 20.9+). Keine Datenbank nötig – ohne `DATABASE_URL`
läuft eine eingebettete PostgreSQL-Instanz (PGlite) im Ordner `.data/`.

```bash
npm install
```

```bash
npm run build
```

```bash
INSECURE_COOKIES=true npm start
```

Dann <http://localhost:3000> öffnen → **Anmelden** → eine Demo-Rolle wählen
(Navigator, Admin, Fahrer, Crew-Fahrer). Das Demo-Projekt wird beim ersten Aufruf erzeugt,
die Simulation läuft mit 30-facher Geschwindigkeit. Über **Demo-Steuerung** (oben) lassen sich
Szenarien auslösen: Zeit vorspulen, Funkloch Fahrer/Auto, Fahrer hält an, Defekt,
Crew verspätet, nächsten Stopp auslassen, **Demo zurücksetzen**.

`INSECURE_COOKIES=true` nur lokal ohne HTTPS verwenden. Für Entwicklung: `npm run dev`.

## Ansichten

| Ansicht | Für | Inhalt |
|---|---|---|
| **Command Center** `/p/<id>` | Navigator (Desktop/Tablet) | Grosse Karte, Gerätekarten, einklappbares Einsatzpanel (nächster Stopp, Puffer, Navigation, Nachrichten, Verpflegung, Notfall), Stopp-Zeitleiste. Ab 1600 px zusätzlich Roadbook-Spalte. |
| **Fahrer** `/p/<id>/fahrer` | Fahrer (Handy) | Nächster Treffpunkt, Distanz entlang Route, ETA, Crew-Status, Verpflegung, grosse Tasten (ETA 20, Stopp, Mechanik, kalt, heiss, ich halte an, SOS), 144/112. |
| **Fahrzeug** `/p/<id>/fahrzeug` | Crew-Fahrer (Handy) | Nächste Parkplatz-Einfahrt, Autonavigation (Google/Apple/Waze), Fahrzeit, ETA Auto/Fahrer, Puffer, einzelne Autoabschnitte. |
| **Roadbook** `/p/<id>/roadbook` | Admin/Navigator | GPX-Import & Versionen, Höhenprofil, Stopp-Editor mit getrennten Pins, Verpflegungsplan, Einstellungen. |
| **Notfall** `/p/<id>/notfall` | alle Crew | Letzte bestätigte Position (kopierbar), Notrufnummern CH/FR, Kontakte, Checklisten, Race Card Funk. |
| **Verwaltung** `/p/<id>/verwaltung` | Admin | Tracker-Geräte (Token einmalig sichtbar), Personen/Rollen, Gast-Links, Fortschrittskorrektur, Export/Löschung, Protokoll. |
| **Gast** (Link `/api/guest/<token>` → `/p/<id>/gast`) | Familie/Freunde | Zeitlich begrenzt, nur Live-Karte, keine Kontakte/Notizen/Nachrichten. |

## Technik & Architekturentscheide

- **Next.js 16 (App Router) + TypeScript strict**, **MapLibre GL**, **Zod** für jede Eingabe.
- **PostgreSQL** (empfohlen mit **PostGIS**) über `pg`; identisches SQL läuft auch auf **PGlite**
  (eingebettet, für Demo/Tests/Einzelserver). Migrationen in `db/migrations/`, PostGIS wird
  automatisch genutzt, falls vorhanden (Geography-Spalten + GiST-Indizes).
- **Eigene Anmeldung statt Supabase:** scrypt-Passwörter, Session-Cookie (httpOnly, SameSite,
  Secure), Rollen pro Projekt (admin, navigator, crew_driver, rider, guest mit Ablauf),
  zentrale Prüfung `authorize()` in jeder Projekt-API. Damit entfällt Row Level Security, weil
  der Browser **nie direkt** mit der Datenbank spricht – alle Zugriffe laufen über den Server.
- **Server berechnet das Lagebild** (`buildSnapshot`): Fortschritt, ETAs, Puffer, Verpflegung,
  Warnungen. Der Browser rendert und interpoliert nur das Alter der Positionen.
- **Echtzeit:** Server-Sent Events als Auslöser + Abfrage-Fallback alle 10 s.
- **Tracking-Eingang:** eigene App für Android/iPhone (siehe docs/APPS.md), OwnTracks (HTTP-Modus, Basic Auth) und Traccar Client (OsmAnd-Protokoll);
  Browser-Freigabe nur als Notlösung. Geräte-Token getrennt pro Gerät, nur als SHA-256 gespeichert,
  widerrufbar, rotierbar, Rate-Limits pro IP und Gerät.
- **Autorouting serverseitig** über austauschbaren Adapter (openrouteservice, OSRM, GraphHopper,
  TomTom mit Verkehr). Die Fahrer-GPX wird **nie** als Autoroute verwendet. Fällt das Routing aus,
  zeigt die App eine Warnung und einen externen Navigationslink – **keine erfundene Fahrzeit**.
- **Offline/PWA:** Service Worker cacht App-Shell und letzte Lagebilder; Aktionen gehen in eine
  Ausgangs-Warteschlange (Status „wartend / Fehler / Konflikt“), Konflikte werden angezeigt,
  nie still überschrieben. Kartenkacheln werden **nicht** vorab gecacht (Anbieterregeln).

Details: [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md)

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver |
| `npm run build` / `npm start` | Produktion (Port 3000) |
| `npm run migrate` | Migrationen (DATABASE_URL bzw. PGLITE_DIR) |
| `npm run seed:demo` | Demo-Projekt neu erzeugen |
| `npm run create-admin -- --email … --name "…" [--project "…"]` | Echtes Projekt + Admin anlegen (Passwort wird abgefragt) |
| `npm test` | Unit- und Integrationstests (Vitest, In-Memory-Postgres) |
| `npm run test:e2e` | Bedienablauf im Browser (Server muss laufen, Playwright nötig) |
| `npm run typecheck` | TypeScript-Prüfung |

## Dokumentation

- [Deployment](docs/DEPLOYMENT.md)
- [Tracker einrichten (Fahrer- und Crew-Handy)](docs/TRACKER-SETUP.md)
- [GPX importieren](docs/GPX-IMPORT.md)
- [Parkplätze und Treffpunkte bestätigen](docs/PARKPLATZ-BESTAETIGEN.md)
- [Datenschutz: gespeicherte Daten, Export, Löschung](docs/DATENSCHUTZ.md)
- [Externe Konten, Schlüssel und Kosten](docs/KONTEN-UND-KOSTEN.md)
- [Testergebnisse](docs/TESTERGEBNISSE.md)
- [Offene Punkte – Entscheide der Projektleitung](docs/OFFENE-PUNKTE.md)

## Ehrliche Grenzen

- Web-Nachrichten ersetzen weder Funk noch Notruf. Die App alarmiert **nie** automatisch
  Rettungsdienste und behauptet nie „Hilfe ist unterwegs“.
- Browser-Standortfreigabe funktioniert nur zuverlässig, solange App/Browser im Vordergrund sind.
  Für 20 h: OwnTracks oder Traccar Client.
- Garmin LiveTrack hat keine öffentliche API; ein Scraping wird bewusst nicht umgesetzt.
- Alle Demo-Daten (Route, Pins, Positionen, Autostrecken) sind fiktiv und überall als DEMO markiert.
  Für die Roadbook-Kandidaten wurden **keine** Parkplatz-Einfahrten oder Treffpunkt-Koordinaten erfunden.
