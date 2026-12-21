# Tracker einrichten (Fahrer-Handy und Crew-Handy)

Für die 20-h-Fahrt **nicht** die Browser-Freigabe verwenden: Ein Browser meldet den Standort nur
zuverlässig, solange er im Vordergrund läuft und der Bildschirm an ist. Dafür gibt es native Apps,
die im Hintergrund senden:

| App | Plattform | Protokoll | Empfehlung |
|---|---|---|---|
| **OwnTracks** | iOS, Android | HTTP-Modus, JSON, Basic Auth | **empfohlen** |
| **Traccar Client** | iOS, Android | OsmAnd-Protokoll, Token im Pfad | Alternative |
| Browser | alle | Web Geolocation | nur kurze Tests |
| Garmin LiveTrack | – | keine öffentliche API | **nicht integriert** |

## 1. Gerät in der App anlegen (Admin)

1. **Verwaltung → Tracking-Geräte → Gerät anlegen**.
2. Rolle **Fahrer** bzw. **Auto**, Bezeichnung (z. B. „Fahrer-Handy“), Name der Person, Quelle wählen.
3. Nach dem Speichern erscheinen **einmalig**: Server-URL, Benutzer (z. B. `fahrer-3fa2c1`) und
   Passwort/Token. Das Token wird nur als Hash gespeichert und kann später **nicht** mehr angezeigt
   werden – sofort ins Handy eintragen. Bei Verlust: **Token erneuern** (altes wird ungültig).
4. Für jedes Handy ein eigenes Gerät anlegen. Fahrer- und Auto-Token sind strikt getrennt.

## 2. OwnTracks (empfohlen)

### iPhone
1. OwnTracks aus dem App Store installieren, öffnen, Standortzugriff **„Immer“** erlauben,
   „Genauer Standort“ an.
2. Oben links (i) → **Settings**:
   - **Mode**: `HTTP`
   - **URL**: `https://<ihre-domain>/api/ingest/owntracks`
   - **Authentication**: an, **UserID** = angezeigter Benutzer, **Password** = Token
   - **TrackerID**: beliebig (z. B. `FA` / `AU`)
3. Unten in der Karte den Modus **Move** wählen (sendet bei Bewegung häufig; für das Auto ebenfalls Move).
4. Einstellungen → Allgemein → **Hintergrundaktualisierung** für OwnTracks an; Stromsparmodus aus.

### Android
1. OwnTracks aus dem Play Store installieren, Standort **„Immer zulassen“**, genaue Position an.
2. Menü → **Preferences → Connection**:
   - **Mode**: `HTTP`
   - **Host**: `https://<ihre-domain>/api/ingest/owntracks`
   - **Identification**: Username = Benutzer, Password = Token, Device ID beliebig
3. **Preferences → Advanced**: „Remote configuration“ aus. Monitoring-Modus **Move**.
4. Android-Einstellungen → Apps → OwnTracks → Akku → **Nicht optimieren / Unbeschränkt**.
   Bei Samsung/Xiaomi zusätzlich „App nie in den Ruhezustand versetzen“.

### Prüfen
- In OwnTracks **Publish now** (bzw. Upload-Symbol) tippen.
- Im Command Center erscheint die Gerätekarte mit Zeit „vor x Sekunden“ und Status **LIVE**.
- Falsches Passwort → HTTP 401; die App zeigt einen Fehler, die Position wird verworfen.

## 3. Traccar Client (Alternative)

1. Traccar Client installieren (iOS/Android).
2. **Server URL**: die in der Verwaltung angezeigte Adresse
   `https://<ihre-domain>/api/ingest/osmand/<token>` (Token ist Teil der URL, deshalb **nur HTTPS**).
3. **Device identifier**: beliebig; **Location accuracy**: high; **Frequency**: 15–30 s;
   **Distance**: 0; Service starten.
4. Akku-Optimierung für die App deaktivieren (wie oben).

## 4. Empfehlungen für die Fahrt

- Beide Handys ab Start an Strom (Auto: USB; Fahrer: Powerbank in Trikot/Rahmentasche).
- Fahrer: Flugmodus **nicht** einschalten; in Funklöchern speichern beide Apps Positionen und
  senden sie später – die App sortiert sie historisch ein, ohne die „Jetzt“-Anzeige zurückzusetzen.
- Status-Schwellen (Standard): **VERZÖGERT** ab 2 min, **OFFLINE** ab 5 min ohne neue Position –
  anpassbar unter Roadbook → Einstellungen.
- Tracking pausieren/stoppen: Verwaltung → **Tracking stoppen** (Meldungen werden danach verworfen)
  oder Gerät **widerrufen** (Token ungültig).
- Nach der Fahrt: Verwaltung → Datenschutz → Export, dann **Standorthistorie löschen**.

## 5. Browser-Freigabe (nur Test)

Fahrer- oder Crew-Ansicht → „Standort freigeben“. Gilt nur für das eigene, dem Benutzer
zugewiesene Gerät und nur solange die Seite offen und aktiv ist. Für den Einsatz ungeeignet.
