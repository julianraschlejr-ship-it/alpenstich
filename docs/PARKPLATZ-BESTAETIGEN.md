# Parkplätze und Treffpunkte bestätigen

Die Roadbook-Kandidaten (S01 Zernez, S02 Bergün, S03 Ilanz, S04 Andermatt, S05 Grimselpass,
S06 Brienz, S07 Jaun, S08 Morges sowie die Fallbacks Disentis, Meiringen, Wimmis, Oron-la-Ville,
Versoix) sind im echten Projekt **ohne Koordinaten** als **Entwurf** angelegt. Die App erfindet
keine Parkplätze oder Treffpunkte. Die Karte zeigt bis dahin nur eine gestrichelte **Schätzung**
auf der GPX (Planungs-km).

## Zwei getrennte Pins pro Stopp

| Pin | Bedeutung | Wofür |
|---|---|---|
| **Fahrer-Treffpunkt** | Wo der Fahrer anhält (auf/nahe der GPX) | Distanz entlang GPX, Fahrer-ETA |
| **Parkplatz-Einfahrt (Auto-Pin)** | Wo das Auto hineinfährt | Autoroute, Navigation, Auto-ETA |

Ein Stopp kann **nur bestätigt** werden, wenn **beide** Pins gesetzt sind.

## Ablauf (Roadbook → Stopps → Stopp wählen)

1. **Fahrer-Treffpunkt**: „Auf Karte setzen“ und auf die Karte klicken, oder Koordinaten eingeben
   (z. B. aus Google Maps: Rechtsklick → Koordinaten kopieren). Genauigkeit wählen:
   *vor Ort geprüft* oder *ungefähr – nicht vor Ort geprüft*.
2. **Parkplatz-Einfahrt**: ebenso – bewusst die **Einfahrt**, nicht die Mitte des Platzes.
3. Fussweg Parkplatz → Treffpunkt, Zufahrt, Parkrecht (privat/öffentlich, Gebühren, Nachtverbot),
   Passhinweise, Sperrungen, max. Stoppdauer, Material und Aufgaben ergänzen.
4. **Speichern**, dann **Bestätigen**. Die Autoroute wird neu berechnet.
5. Optional **Nächste Fallback-Option** zuordnen (z. B. S04 Andermatt → Disentis bzw. umgekehrt).

Ungenaue oder ungeprüfte Pins werden auf Karte, Fahrzeugansicht und Roadbook sichtbar gekennzeichnet.

## Prüfliste je Stopp

- Ist die Einfahrt **um die geplante Uhrzeit** offen (Nacht, Barriere, Markt, Baustelle)?
- Darf dort angehalten/geparkt werden? Gebühren? Kleingeld/App?
- Kann das Auto in Fahrtrichtung wieder auf die Autoroute?
- Liegt der Treffpunkt auf der **richtigen Strassenseite** und ohne Verkehrsgefährdung?
- Wie lang ist der Fussweg mit Material? Licht nachts?
- Handyempfang vorhanden? Funkreichweite?
- Pass-Stopps (Grimsel): Wind, Temperatur, Kleidung, Sperrzeiten.
- Grenzübertritt/Frankreich am Ende: Roaming, Notruf 112, Zieladresse.

## Änderungen während der Fahrt

- **Stopp auslassen** (Command Center): nächster Stopp, Autoroute, Distanzen, Verpflegung und ETAs
  werden neu berechnet; automatisch geht die Nachricht `MISSED Sx` mit der nächsten bestätigten
  Alternative an alle.
- Jede Änderung wird mit Zeit und Person im Protokoll gespeichert. Gleichzeitige Änderungen an
  demselben Stopp führen zu einem sichtbaren **Konflikt** statt stillem Überschreiben.
