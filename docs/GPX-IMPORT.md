# Fahrer-GPX importieren

**Roadbook → Fahrer-GPX**: Datei auf das Feld ziehen oder „Datei wählen“.

## Was beim Import passiert

1. **Prüfung**: Grösse (max. 30 MB), gültiges XML, `<gpx>`-Wurzel, mindestens zwei gültige Punkte.
   Mehr als 5 % ungültige Koordinaten → Ablehnung mit Erklärung. Fehlende Höhen werden toleriert
   (Hinweis: Höhenmeter/ETA dann ungenauer).
2. **Original** wird **unverändert** gespeichert (Download jederzeit unter „Versionen“).
   Eine identische Datei (gleicher SHA-256) erzeugt **keine** neue Version.
3. **Tracks/Segmente/Routen**: Alle `<trk>/<trkseg>` (oder `<rte>`, falls keine Tracks) werden
   übernommen. **Lücken zwischen Segmenten werden nicht mit einer Geraden verbunden**; sie werden
   als Lücke mit Luftlinien-Abstand angezeigt und zählen nicht zur Renn-Distanz.
4. **Wegpunkte** (`<wpt>`) erscheinen als Punkte auf der Karte (Pässe, Hinweise).
5. **Auswertung**: Länge entlang Route, Höhenmeter (geglättet), min./max. Höhe, Höhenprofil.
6. Für die Kartenanzeige wird eine vereinfachte Linie berechnet; die Berechnungen (Fortschritt, ETA)
   verwenden immer die volle Auflösung.

## Versionen

- Die **erste** Datei wird automatisch aktiv. Weitere Dateien werden als neue Version gespeichert
  und erst nach **Aktivieren** verwendet.
- Beim Aktivieren werden Stopps mit Fahrer-Treffpunkt neu auf die Route projiziert. Liegt ein
  bestätigter Treffpunkt mehr als 150 m neben der neuen Route, wird der Stopp auf **„zu prüfen“**
  zurückgesetzt.
- **Historische Positionen** behalten ihre ursprüngliche Zuordnung (Version und km) – nichts wird
  rückwirkend umgedeutet. Der aktuelle Fortschritt wird ab der nächsten Position neu bestimmt.

## Tipps

- Export aus Komoot/Strava/Garmin Connect/RideWithGPS als **GPX Track** (nicht als „Route“ mit
  wenigen Stützpunkten), mit Höhen.
- Die Fahrer-GPX ist **nur** für den Fahrer. Die Autostrecke wird separat zwischen bestätigten
  Parkplätzen über den Routingdienst berechnet.
