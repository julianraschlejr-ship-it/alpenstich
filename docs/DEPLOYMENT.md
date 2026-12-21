# Deployment

## Anforderungen an den Betrieb

- **Ein** dauerhaft laufender Node.js-Prozess (Node 22). Die App nutzt Server-Sent Events,
  einen prozessinternen Ereignisbus und speicherinterne Rate-Limits. **Nicht** auf
  Serverless-Plattformen (Vercel Functions, Lambda) betreiben und **nicht** mehrere Instanzen
  parallel starten (siehe „Grenzen“).
- **PostgreSQL 14+**, empfohlen mit **PostGIS 3**. PostGIS ist optional; ohne PostGIS fehlen nur
  die Geodaten-Spalten/Indizes, alle Berechnungen laufen trotzdem.
- **HTTPS** zwingend (Tracker senden Tokens, Cookies sind `Secure`).

## Variante 0: Railway (ohne Befehle)

Siehe [RAILWAY.md](RAILWAY.md). Ersteinrichtung im Browser unter `/setup`. Sie ist nur möglich, solange es kein echtes Projekt mit Admin gibt, und nur mit `SETUP_TOKEN` (mindestens 12 Zeichen). `railway.json` setzt den Health-Check (`/api/health`) und genau eine Instanz.

## Variante A: kleiner VPS mit Docker Compose (empfohlen)

1. Server (z. B. 2 vCPU / 2–4 GB RAM, Standort CH/EU) mit Docker und Docker Compose.
2. Repository auf den Server kopieren, daneben eine `.env` mit mindestens:
   ```
   POSTGRES_PASSWORD=<langes zufälliges Passwort>
   DEMO_ENABLED=false
   ROUTING_PROVIDER=tomtom      # oder ors
   TOMTOM_API_KEY=<schlüssel>
   ```
3. Starten:
   ```bash
   docker compose up -d --build
   ```
   Der Container führt beim Start die Migrationen aus.
4. HTTPS-Reverse-Proxy davor, z. B. **Caddy** (holt Zertifikate automatisch):
   ```
   race.example.ch {
     reverse_proxy 127.0.0.1:3000 {
       flush_interval -1     # wichtig für Server-Sent Events
     }
   }
   ```
5. Admin und Projekt anlegen:
   ```bash
   docker compose exec app npx tsx scripts/create-admin.ts --email you@example.ch --name "Vorname Name" --project "Alpenstich 2027"
   ```
6. Anmelden, GPX importieren, Stopps bestätigen, Geräte anlegen, Crew einladen
   (Verwaltung → Personen; Passwort persönlich übergeben).

## Variante B: ohne Docker

```bash
npm ci
```

```bash
npm run build
```

```bash
DATABASE_URL=postgres://… npm run migrate
```

```bash
DATABASE_URL=postgres://… DEMO_ENABLED=false NODE_ENV=production npm start
```

Prozess mit systemd oder pm2 dauerhaft betreiben; davor HTTPS-Proxy wie oben.

## Variante C: gehostete Datenbank

Supabase, Neon o. ä. als reines PostgreSQL verwenden (`DATABASE_URL`, `DATABASE_SSL=true`).
Die App greift ausschliesslich serverseitig zu; der Datenbankzugang (Connection-String) gehört
nur in die Server-Umgebung. Supabase-Auth/-Realtime werden nicht benötigt.

## Nach dem Deployment prüfen

- `https://<domain>/api/config` liefert die Kartenkonfiguration (ohne Geheimnisse).
- Anmeldung funktioniert; Cookie ist `Secure` und `HttpOnly`.
- Tracker-Test: OwnTracks „Publish now“ → Gerätekarte LIVE.
- Bei `ROUTING_PROVIDER`: Autoroute erscheint blau zwischen bestätigten Parkplätzen. Ohne Routing:
  Warnung „Routing ausgefallen“ und externer Navigationslink.
- `DEMO_ENABLED=false` → keine Demo-Logins sichtbar.

## Backups

- PostgreSQL täglich sichern (`pg_dump`), mindestens bis nach der Fahrt.
- Vor der Fahrt: Projekt-Export (Verwaltung → Alles exportieren) als zusätzliche Sicherung.

## Grenzen der aktuellen Version

- **Eine Instanz**: Echtzeit-Benachrichtigung und Rate-Limits sind prozessintern. Für mehrere
  Instanzen wären PostgreSQL `LISTEN/NOTIFY` (oder Redis) und ein gemeinsamer Rate-Limiter nötig.
  Für ein Team von 3–6 Personen reicht eine Instanz deutlich.
- Der Demo-Simulator läuft im Serverprozess; im Echtbetrieb `DEMO_ENABLED=false` setzen.
- Das Docker-Image wurde in der Entwicklungsumgebung nicht vollständig gebaut (kein Paketzugriff
  aus Containern heraus); `npm run build` und der Start ohne Docker wurden geprüft.
