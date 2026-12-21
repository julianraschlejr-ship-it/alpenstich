# Datenschutz: welche Daten, wer sieht was, Export und Löschung

## Gespeicherte Daten

| Bereich | Daten | Tabelle(n) |
|---|---|---|
| Personen | E-Mail, Name, Passwort-Hash (scrypt), Telefon je Projekt, Rolle | `users`, `memberships` |
| Sitzungen | Hash des Sitzungs-Tokens, Ablauf (14 Tage, Gäste kürzer) | `sessions` |
| Tracker | Bezeichnung, Rolle, Quelle, Benutzername, **Hash** des Geräte-Tokens, letzte 4 Zeichen | `devices` |
| Standorte | Koordinaten, **Gerätezeit und Empfangszeit getrennt**, Genauigkeit, Tempo, Richtung, Höhe, Akku, Prüf-Flags, zugeordneter Renn-km | `location_updates`, `latest_device_positions`, `rider_progress` |
| Route | Original-GPX unverändert, abgeleitete Punkte/Profil, Versionen | `route_versions`, `route_pois` |
| Einsatz | Stopps inkl. Pins und Notizen, Statuswechsel, Übergaben, Inventar, Nachrichten und Quittungen, Vorfälle | `stops`, `stop_status_events`, `handovers`, `inventory`, `messages`, `message_acks`, `incidents` |
| Autorouten | berechnete Autoabschnitte (Geometrie, Dauer, Anbieter) | `crew_route_legs` |
| Protokoll | Wer hat wann was geändert | `audit_events` |

Nicht gespeichert: Klartext-Passwörter, Klartext-Tokens, IP-Adressen (nur kurzzeitig im
Arbeitsspeicher für Rate-Limits), Daten von Dritten.

## Wer sieht was

| Rolle | Live-Karte | Verlauf/Spuren | Notizen, Kontakte, Nachrichten | Verwaltung |
|---|---|---|---|---|
| Admin | ja | ja | ja | ja |
| Navigator | ja | ja | ja | Export |
| Crew-Fahrer | ja | – | ja | – |
| Fahrer | ja | – | ja | – |
| Gast (befristet) | ja | – | **nein** | – |

- Ohne Anmeldung gibt es **keinen** Zugriff auf Standorte. Gast-Links werden von einem Admin
  bewusst erzeugt, sind auf max. 72 h befristet, widerrufbar (beendet auch bereits geöffnete
  Gast-Sitzungen), und jede Einlösung wird protokolliert.
- Tracker-Endpunkte nehmen nur Meldungen mit gültigem Geräte-Token an; ein Gerät kann nur für
  sich selbst melden. Widerrufene oder gestoppte Geräte werden abgewiesen bzw. verworfen.
- Browser-Freigabe: nur für das eigene, zugewiesene Gerät.

## Nach der Fahrt

1. **Verwaltung → Datenschutz → Alles exportieren (JSON)**: Projekt, Stopps, Routenversionen,
   Positionen, Nachrichten, Übergaben, Protokoll (ohne Token-Hashes und Passwörter).
2. **Standorthistorie löschen**: entfernt alle Positionsmeldungen, letzte Positionen und den
   Fortschritt; der Vorgang wird protokolliert.
3. Geräte **widerrufen**, Gast-Links und nicht mehr benötigte Zugänge entziehen.
4. Optional das ganze Projekt löschen (API `DELETE /api/p/<id>/project`, nur Admin).
5. In OwnTracks/Traccar auf den Handys die Server-Einstellungen entfernen.

Hinweis: Datenbank-Backups enthalten die Daten bis zu ihrem Ablauf – Backup-Aufbewahrung
entsprechend kurz halten.
