# Alpenstich als App (Android und iPhone)

Die App unter `mobile/` ist eine schlanke native Hülle (Capacitor). Sie zeigt die gewohnte
Race-Control-Seite und sendet zusätzlich den **Standort im Hintergrund** (auch bei gesperrtem
Bildschirm). OwnTracks wird auf diesem Handy damit überflüssig.

- Web-Änderungen erscheinen sofort in der App (sie lädt die Seite vom Server) – kein neuer App-Build nötig.
- Ein neuer App-Build ist nur bei Änderungen unter `mobile/` nötig.

## Standort senden in der App

1. In der App anmelden, Ansicht **Fahrer** (Radfahrer) bzw. **Fahrzeug** (Auto-Handy) öffnen.
2. **„Standort senden einschalten“** tippen. Standort auf **„Immer erlauben“** stellen,
   unter Android Benachrichtigungen erlauben (die feste Benachrichtigung zeigt, dass gesendet wird).
3. Das Handy registriert sich dabei selbst als Tracker (eigenes Token, nur gehasht gespeichert,
   in der Verwaltung widerrufbar). Rolle Radfahrer → Fahrer-Gerät, Rolle Crew-Fahrer → Auto-Gerät,
   Admin/Navigator wählen je nach Ansicht.
4. Funkloch: Positionen werden auf dem Handy gepuffert und später nachgeliefert.
5. OwnTracks auf demselben Handy ausschalten (sonst doppelt). Hat eine Rolle mehrere Geräte,
   zählt das eingeschaltete mit der neusten Position.

## Android

GitHub Actions (`.github/workflows/android.yml`) baut die App bei jeder Änderung unter `mobile/`
und legt sie unter **Releases → „android-latest“ → Alpenstich.apk** ab.

- **Direkt installieren (ohne Play Store):** APK auf dem Handy herunterladen, öffnen,
  „Installation aus dieser Quelle zulassen“ bestätigen.
- **Play Store:** Google-Play-Developer-Konto (einmalig 25 USD). Einen Upload-Schlüssel erzeugen
  und als Repository-Secrets hinterlegen: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Dann entsteht zusätzlich `Alpenstich-PlayStore.aab`,
  die in der Play Console hochgeladen wird (am einfachsten als *interner Test* für die Crew).
  Achtung: Mit Store-Schlüssel signierte App kann eine vorher direkt installierte APK nicht
  überschreiben – diese vorher deinstallieren.
- Google verlangt für Standort im Vordergrunddienst eine Erklärung in der Play Console
  (Zweck: Live-Position der Fahrt an die eigene Crew).

## iPhone

Ohne Apple-Developer-Konto (99 USD/Jahr) lässt sich keine eigene App auf ein iPhone bringen.

1. Konto auf developer.apple.com anlegen (Freischaltung dauert 1–2 Tage).
2. In App Store Connect eine App anlegen: Bundle-ID `ch.alpenstich.racecontrol`, Name „Alpenstich“.
3. App Store Connect → Benutzer und Zugriff → Integrationen → API-Schlüssel (Rolle „App Manager“) erstellen.
4. Repository-Secrets hinterlegen: `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`,
   `ASC_KEY_P8_BASE64` (Inhalt der .p8-Datei base64-kodiert).
5. GitHub → Actions → **iOS-App** → *Run workflow*. Der Build landet in **TestFlight**.
6. In TestFlight die Crew als interne Tester einladen; sie installieren über die TestFlight-App.
   Ein öffentlicher App-Store-Eintrag ist für eine private Fahrt nicht nötig.

## Lokal bauen (optional)

```bash
cd mobile && npm ci && npx cap sync      # Node 24 nötig
npx cap open android                      # Android Studio
npx cap open ios                          # Xcode (nur macOS)
```
