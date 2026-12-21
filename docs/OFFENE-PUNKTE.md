# Offene Punkte – nur durch die Projektleitung zu entscheiden

1. **Parkplatz-Einfahrten und Fahrer-Treffpunkte** für alle Stopps (S01–S08, Fallbacks) vor Ort
   bzw. per Karte/Streetview festlegen. Die App erfindet keine; ohne beide Pins bleibt ein Stopp
   unbestätigt und das Auto wird nicht dorthin geroutet.
2. **S04 Andermatt vs. Disentis** (und weitere Fallbacks): welcher ist Hauptstopp, welche
   Fallback-Zuordnung gilt je Stopp?
3. **Zielpunkt** westlich von Genf (Schweiz oder Frankreich), Grenzübergang und km der Grenze
   (Roadbook → Einstellungen → „Grenze CH→FR bei km“ für den 112-Hinweis).
4. **Routingdienst**: TomTom (mit Verkehr) oder openrouteservice (ohne Verkehr)? Konto anlegen und
   Schlüssel nur serverseitig hinterlegen.
5. **Basiskarte**: swisstopo (ohne Schlüssel) reicht für die Schweiz; Darstellung im Raum
   Genf/Frankreich vor der Fahrt prüfen. Falls ungenügend: MapTiler mit domain-beschränktem Schlüssel.
6. **Hosting und Domain** (VPS-Anbieter, Domainname), wer das System betreut und ob
   Backups/Logs nach der Fahrt gelöscht werden.
7. **Fahrer-Parameter** für die ETA: Flach-Tempo, VAM, max. Abfahrtstempo, Ermüdung %/h
   (Standard 33 km/h, 1050 m/h, 55 km/h, 0,8 %/h) – aus eigenen Trainingsdaten setzen.
8. **Verpflegungsziele** (g KH/h, ml/h, Natrium/l, Flaschengrösse, Flaschen am Rad, Reserve) –
   individuell; die App gibt nur Planungswerte, keine medizinische Empfehlung.
9. **Schwellen** VERZÖGERT/OFFLINE (Standard 2/5 min), Vorbereitungszeit am Parkplatz (15 min),
   Mindestpuffer für „voraus“ (10 min).
10. **Funkkanäle** (Haupt/Ersatz) und Verhalten bei Funkloch (Freitext „Vereinbarungen“), Notfallkontakte und Backup-Kontakt (Roadbook → Einstellungen).
11. **Gast-Links** für Familie/Freunde: ja/nein, Dauer (max. 72 h).
12. **Aufbewahrung** nach der Fahrt: wann Standorthistorie gelöscht wird.
