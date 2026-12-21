# Externe Konten, Schlüssel und ungefähre Kosten

Preise und Gratis-Kontingente ändern sich – vor der Entscheidung beim Anbieter prüfen.
Die Angaben sind grobe Richtwerte für **einen** Einsatz mit 3–6 Personen.

| Zweck | Optionen | Schlüssel nötig? | Wo eintragen | Kosten (ca.) |
|---|---|---|---|---|
| **Server** | VPS (z. B. Hetzner, Infomaniak, Exoscale), Fly.io, Render (dauerhafter Prozess) | Konto | – | ca. CHF/EUR 5–15 pro Monat; nur für die Vorbereitungs- und Einsatzzeit nötig |
| **Domain + HTTPS** | beliebiger Registrar; Zertifikat via Let's Encrypt (Caddy) | Konto | DNS | ca. CHF 10–20 pro Jahr; Zertifikat gratis |
| **Datenbank** | PostgreSQL/PostGIS im selben Docker-Compose (gratis) oder gehostet (Supabase, Neon) | Connection-String | `DATABASE_URL` (nur Server) | 0 bis ca. 25 pro Monat |
| **Basiskarte** | **swisstopo Light Base Map** (Standard, ohne Schlüssel, offene Behördendaten) | nein | `MAP_PROVIDER=swisstopo` | gratis; Nutzungsbedingungen geo.admin.ch beachten |
| | MapTiler (falls mehr Detail/Frankreich gewünscht) | ja, **im Browser sichtbar** → beim Anbieter auf Domain beschränken | `MAPTILER_KEY` | Gratis-Stufe für kleine Nutzung; bezahlte Stufen ab ca. 25 USD/Monat |
| **Autorouting (ohne Verkehr)** | openrouteservice (Gratis-Konto mit Tageskontingent) | ja (nur Server) | `ROUTING_PROVIDER=ors`, `ORS_API_KEY` | gratis im Rahmen des Kontingents |
| | OSRM (eigener Server, OSM-Daten Schweiz/Frankreich) | nein | `OSRM_BASE_URL` | Serverkosten; Aufwand für Einrichtung |
| | GraphHopper | ja (nur Server) | `GRAPHHOPPER_API_KEY` | Gratis-Stufe vorhanden |
| **Autorouting mit Verkehr** | **TomTom Routing API** (empfohlen für die Fahrt) | ja (nur Server) | `ROUTING_PROVIDER=tomtom`, `TOMTOM_API_KEY` | Gratis-Tageskontingent reicht für einen Einsatz |
| **Tracker-Apps** | OwnTracks, Traccar Client | nein | auf den Handys | gratis |
| **Garmin** | LiveTrack: keine öffentliche API | – | – | nicht integriert |
| **Funk** | Rocky Talkie (vorhanden) | – | – | – |

## Abschätzung der Routing-Anfragen

- Geplante Autoabschnitte: ~10–15 Anfragen (werden zwischengespeichert, nur bei Pin-Änderung neu).
- Live-Abschnitt Auto → nächster Parkplatz: Neuberechnung bei > 800 m Bewegung oder nach
  5 min (mit Verkehr 2 min) → über 20 h ca. 300–700 Anfragen.
- Das liegt bei den genannten Anbietern im Bereich der Gratis-Kontingente.

## Sicherheit der Schlüssel

- Routing- und Datenbankschlüssel werden **nur** serverseitig gelesen und nie an den Browser
  ausgeliefert. Die Konfigurations-API `/api/config` liefert nur die Kartenstil-URL.
- Einzige Ausnahme systembedingt: Ein Kartenschlüssel (MapTiler), weil der Browser die Kacheln
  selbst lädt. Deshalb ist swisstopo ohne Schlüssel der Standard. Wer MapTiler nutzt, beschränkt
  den Schlüssel beim Anbieter auf die eigene Domain.
