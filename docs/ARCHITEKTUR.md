# Architektur

```
Handys (OwnTracks / Traccar)  ──HTTPS──▶  /api/ingest/*  ──▶  ingestFix()  ──▶  PostgreSQL
                                                    │                         (PostGIS optional)
Browser (Crew, Fahrer, Gast) ◀──SSE/Poll── /api/p/<id>/state ◀── buildSnapshot()
        │                                                          │
        └── Aktionen (Outbox, CSRF-Header) ──▶ /api/p/<id>/…  ──▶ services.ts ──▶ Routing-Adapter
                                                                                 (ORS/OSRM/GH/TomTom)
```

## Verzeichnisse

| Pfad | Inhalt |
|---|---|
| `src/lib/core/` | Reine Fachlogik ohne I/O: GPX, Geometrie, Routenindex, Map-Matching, Tracking-Bewertung, ETA, Crew-Puffer, Verpflegung, Stopps, Rechte, Zeit/Zeitzone. Vollständig unit-getestet. |
| `src/lib/server/` | Datenbank, Anmeldung, API-Hülle, Ingest, Routing-Adapter, Autoabschnitte, Lagebild, Dienste. |
| `src/lib/demo/` | Demo-Route (künstlich), Seed, Simulator, Steuerung. |
| `src/app/api/` | HTTP-Endpunkte. |
| `src/app/p/[pid]/` | Ansichten. |
| `db/migrations/` | SQL-Migrationen. |

## Datenmodell (Auszug)

`projects`, `users`, `sessions`, `memberships` (Rolle, Ablauf, Widerruf), `guest_links`,
`devices` (Token-Hash), `route_versions` (Original-GPX + abgeleitete Daten, eindeutig pro Projekt
und SHA-256 → keine doppelte Speicherung), `route_pois`, `stops` (zwei Pins, Genauigkeit,
optimistische Version), `stop_status_events`, `location_updates` (Gerätezeit ≠ Empfangszeit,
Flags, Routen-Version und km zum Zeitpunkt), `latest_device_positions`, `rider_progress`,
`crew_route_legs` (geplant/live, Hash der Eingaben), `messages`, `message_acks`,
`fuel_products`, `fuel_plans`, `inventory`, `handovers`, `incidents`, `audit_events`, `demo_state`.

Indizes u. a. auf `location_updates(device_id, device_time)`, `(project_id, device_time)`,
Teil-Index für akzeptierte Meldungen, `stops(project_id, sort_order)`; mit PostGIS zusätzlich
GiST auf generierten Geography-Spalten.

## Zentrale Regeln (im Code umgesetzt)

- **Fortschritt** (`core/progress.ts`): nur innerhalb eines physikalisch plausiblen Fensters,
  Kandidaten nahe dem bisherigen km bevorzugt (Schleifen/Parallelen), Einfrieren bei schlechter
  Genauigkeit oder Abseits-Position, einzelne Ausreisser ignoriert, bei mehrfach konsistenter
  Abweichung nur **Resync-Vorschlag** (Crew bestätigt, protokolliert). Nachträge ändern den
  Fortschritt nie rückwärts.
- **Tracking** (`core/tracking.ts`): ungültig/Duplikat/Sprung/verspätet/Nachtrag/Gerätezeit in der
  Zukunft. Neueste Anzeige nur durch neuere Gerätezeit. Status aus dem **Alter der Gerätezeit**.
- **ETA** (`core/eta.ts`): 1-km-Abschnitte mit Flach-Tempo, VAM im Anstieg und begrenzter
  Abfahrt; Kalibrierung aus jüngsten Bewegungsabschnitten; Ermüdung pro Stunde; geplante Stopps;
  Unsicherheit ± (Basis + k·√h). **Kein** Gesamtschnitt × Reststrecke. Manuelle Übersteuerung je Stopp.
- **Crew-Puffer**: früheste Fahrer-Ankunft − (Auto-ETA + Vorbereitung); voraus / knapp / zu spät;
  empfohlene Abfahrt; Auto-ETA nur vom Routingdienst.
- **Verpflegung** (`core/fuel.ts`): Bedarf aus aktueller Abschnittsdauer, auf ganze Einheiten
  gerundet, Reichweitenwarnung, Pickliste, geplant vs. tatsächlich übergeben.
- **Stopps** (`core/stops.ts`): Bestätigung nur mit beiden Pins, erlaubte Statuswechsel,
  nächster Stopp, Alternative nach Auslassen, lange Abschnitte ohne Support.

## Echtzeit & Offline

- SSE-Strom pro Projekt löst ein Neuladen des Lagebilds aus; Fallback-Abfrage alle 10 s.
- Der Client speichert das letzte Lagebild lokal (offline sichtbar, mit Alter) und reiht Aktionen
  in eine Outbox ein. Nachrichten haben eine Client-ID → keine Doppelten bei Wiederholung.
- Stopp-Änderungen tragen eine Version; ein veralteter Stand führt zu HTTP 409 und einem sichtbaren
  Konflikt.
