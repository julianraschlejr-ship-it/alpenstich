# Einfachste Variante: Railway (Schritt für Schritt)

Mit dieser Anleitung läuft Race Control als echte Webseite mit HTTPS. Befehle brauchst du keine.
Kosten: Railway kostet etwa 5 USD pro Monat (Hobby-Plan, Stand bei Erstellung, bitte selbst prüfen).
Die App und die Datenbank laufen beide bei Railway.

> Die Menüs bei Railway können etwas anders heissen als hier beschrieben. Die Schritte bleiben dieselben.

## 1. Konto anlegen
1. Auf **railway.com** gehen und **mit GitHub anmelden**.
2. Einen Plan wählen (Hobby reicht).

## 2. App aus GitHub anlegen
1. **New Project** → **Deploy from GitHub repo**.
2. Railway den Zugriff auf das Repository **alpenstich** erlauben und es auswählen.
3. Railway erkennt das `Dockerfile` und baut die App. Der erste Versuch darf fehlschlagen, weil die Datenbank noch fehlt.

## 3. Datenbank dazunehmen
1. Im selben Projekt: **+ Create** (oder **New**) → **Database** → **PostgreSQL**.
2. Warten, bis die Datenbank grün ist. PostGIS ist nicht nötig.

## 4. Einstellungen der App (Variablen)
Den App-Dienst anklicken → **Variables** → diese Einträge hinzufügen:

| Name | Wert | Wozu |
|---|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | verbindet die App mit der Datenbank (genau so abtippen; Railway setzt die echte Adresse ein) |
| `DEMO_ENABLED` | `false` | keine Demo-Logins auf der echten Seite |
| `SETUP_TOKEN` | eine lange, zufällige Zeichenfolge, z. B. 30 Zeichen | Code für die Ersteinrichtung, irgendwo notieren |

Freiwillig, damit die App die Autostrecke selbst berechnet:

| Name | Wert |
|---|---|
| `ROUTING_PROVIDER` | `ors` |
| `ORS_API_KEY` | dein kostenloser Schlüssel von openrouteservice.org |

Der Schlüssel bleibt auf dem Server und erscheint nie im Browser.
Ohne Routing zeigt die App ehrlich „keine Autoroute berechnet“ und erfindet keine Fahrzeit.

Nach dem Speichern baut Railway die App neu. Das dauert einige Minuten.

## 5. Adresse (Domain) erzeugen
App-Dienst → **Settings** → **Networking** → **Generate Domain**.
Du bekommst eine Adresse wie `https://alpenstich-production.up.railway.app`.

Prüfen: `https://DEINE-ADRESSE/api/health` zeigt `{"ok":true,"db":"pg"}`.
Steht dort `"db":"pglite"`, fehlt `DATABASE_URL` (siehe Schritt 4).

## 6. Ersteinrichtung im Browser
1. `https://DEINE-ADRESSE/setup` öffnen (oder auf der Anmeldeseite **Zur Ersteinrichtung**).
2. Den `SETUP_TOKEN` von oben eingeben, dazu deinen Namen, deine E-Mail, ein Passwort (mindestens 10 Zeichen) und den Projektnamen.
3. **Projekt und Admin anlegen**. Danach bist du angemeldet und im Projekt.

Das geht nur ein einziges Mal. Danach ist `/setup` gesperrt.
Du kannst `SETUP_TOKEN` danach bei Railway löschen.

## 7. Projekt vorbereiten
1. **Roadbook → Fahrer-GPX importieren**: deine GPX-Datei hochladen.
2. **Stopps**: Die Orte an deiner Route sind als Entwürfe ohne Pins angelegt, nämlich Davos, Thusis, Ilanz, Andermatt, Grimsel, Brienz, Jaun, Châtel-St-Denis und Morges, dazu die Fallbacks. Für jeden Stopp den **Treffpunkt** und die **Parkplatz-Einfahrt** setzen und bestätigen. Siehe [PARKPLATZ-BESTAETIGEN.md](PARKPLATZ-BESTAETIGEN.md).
3. **Roadbook → Einstellungen**: bei „Grenze CH→FR bei km“ ungefähr `515` eintragen. Grobe Kartendaten zeigen den Übertritt bei Chancy, bitte selbst prüfen.
4. **Verwaltung → Personen einladen**: Fahrer, Crew-Fahrer:in, Navigator:in.
5. **Verwaltung → Tracker anlegen** und die Handys einrichten (OwnTracks oder Traccar Client). Siehe [TRACKER-SETUP.md](TRACKER-SETUP.md).

## Was du bei Railway nicht änderst
- Den Port nicht. Railway setzt ihn selbst, die App liest ihn aus `PORT`.
- Nur **eine** Instanz laufen lassen (ist in `railway.json` so eingestellt), weil Live-Updates und Rate-Limits im Speicher der App liegen.

## Hilfe bei Problemen
- **Build schlägt fehl:** im App-Dienst unter **Deployments** das Log öffnen. Die letzte Fehlermeldung kopieren und an Claude schicken.
- **`/api/health` zeigt `ok:false`:** Die Datenbank ist nicht erreichbar. Prüfen, ob `DATABASE_URL` genau so eingetragen ist wie oben.
- **„Einrichtung noch gesperrt“:** `SETUP_TOKEN` fehlt oder ist kürzer als 12 Zeichen.
