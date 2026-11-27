# Tank Arena

Ein modernes Multiplayer-Panzerspiel für den Browser – für 2 bis 8 Spieler im selben WLAN.
Ein MacBook startet den Server, alle anderen öffnen einfach die angezeigte Adresse in Safari oder Chrome.
Gesteuert wird nur mit der Tastatur, es gibt keinen Ton.

---

## Schnellstart per Doppelklick (ohne Terminal)

Nur der Mac, auf dem der Server läuft, braucht diese Schritte. Alle anderen öffnen nur eine Adresse im Browser.

### 1. Spiel auf den Mac holen (einmalig)

- Auf der GitHub-Seite des Projekts auf **Code → Download ZIP** klicken.
- Die ZIP-Datei im Ordner „Downloads“ doppelklicken. Es entsteht ein Ordner `tank-arena-main`.
- Den Ordner an einen festen Platz ziehen, z. B. in „Dokumente“.

### 2. Starten

Im Ordner **`Tank Arena starten.command`** doppelklicken. Das Skript erledigt dann alles selbst:

- Fehlt **Node.js**, fragt es, ob Node.js automatisch heruntergeladen werden soll.
  Node.js wird nur in den Spielordner gelegt (unsichtbarer Ordner `.node`), am System wird nichts verändert.
- Beim ersten Start wird die Abhängigkeit `ws` installiert. Dafür ist einmalig eine Internetverbindung nötig.
- Der Server startet und das Spiel **öffnet sich automatisch im Browser**.

Es öffnet sich dabei ein Terminal-Fenster, in das du aber nichts eintippen musst. Das Fenster zeigt nur an, dass der Server läuft.

> **Beim allerersten Doppelklick** meldet macOS eventuell, dass die Datei „nicht geöffnet werden kann“,
> weil sie aus dem Internet stammt. Dann: **Systemeinstellungen → Datenschutz & Sicherheit**,
> ganz nach unten scrollen und bei „Tank Arena starten.command“ auf **Dennoch öffnen** klicken.
> (Bei älteren macOS-Versionen reicht: Rechtsklick auf die Datei → **Öffnen**.) Das ist nur einmal nötig.
>
> Fragt macOS, ob „node“ **eingehende Verbindungen** annehmen darf: **Erlauben** klicken,
> sonst können die anderen Macs nicht beitreten.

### 3. Mitspieler einladen

In der Lobby steht oben rechts die Adresse für die Mitspieler, z. B. `http://192.168.178.23:3000`.
Mit **Kopieren** landet sie in der Zwischenablage und kann per Nachricht verschickt werden.
Alle Macs müssen **im selben WLAN** sein.

### 4. Beenden

Das Terminal-Fenster schließen. Damit wird auch der Server beendet.

---

## Alternative: Start über das Terminal

### 1. Node.js installieren (nur auf dem Server-Mac, einmalig)

1. Öffne <https://nodejs.org> und lade die **LTS-Version** für macOS herunter.
2. Öffne die heruntergeladene `.pkg`-Datei und klicke dich durch die Installation.
3. Öffne das Programm **Terminal** (⌘ + Leertaste → „Terminal“ eingeben → Enter).
4. Prüfe die Installation mit:
   ```bash
   node -v
   ```
   Es sollte eine Versionsnummer wie `v20.x.x` oder höher erscheinen (mindestens 18).

### 2. Spiel herunterladen und vorbereiten

1. Lege den Ordner `tank-arena` z. B. auf den Schreibtisch.
2. Wechsle im Terminal in den Ordner. Tipp: Tippe `cd ` (mit Leerzeichen) und ziehe den Ordner
   aus dem Finder ins Terminal-Fenster, dann Enter:
   ```bash
   cd ~/Desktop/tank-arena
   ```
3. Installiere die einzige Abhängigkeit (die WebSocket-Bibliothek `ws`):
   ```bash
   npm install
   ```

### 3. Server starten

```bash
npm start
```

Im Terminal erscheint z. B.:

```
  ████  TANK ARENA  ████

  Spieler öffnen: http://192.168.178.23:3000
  Auf diesem Mac:  http://localhost:3000
```

> **Hinweis zur macOS-Firewall:** Beim ersten Start fragt macOS eventuell, ob „node“ eingehende
> Verbindungen annehmen darf. Klicke auf **Erlauben**, sonst können die anderen Macs nicht beitreten.

### 4. Mitspielen

- **Alle Spieler** (auch der Server-Mac) öffnen die angezeigte Adresse `http://192.168.x.x:3000` im Browser.
- Alle Macs müssen **im selben WLAN** sein.
- Jeder gibt einen Namen ein (max. 16 Zeichen) und landet in der Lobby.
- Der erste Spieler ist der **Host**: Er wählt Modus und Siegbedingung und startet das Spiel.

### 5. Server beenden

Im Terminal **Ctrl + C** drücken.

---

## Steuerung

| Aktion          | Tasten                     |
|-----------------|----------------------------|
| Drehen          | ← → oder A D               |
| Vor / Zurück    | ↑ ↓ oder W S               |
| Schießen        | Leertaste (halten = Dauerfeuer) |

Wechselst du das Fenster (z. B. mit ⌘ + Tab), werden alle Tasten automatisch losgelassen.
Dein Panzer fährt dann nicht ungewollt weiter.

---

## Spielregeln

- **Ein Treffer zerstört einen Panzer.** Der Schütze bekommt einen Punkt.
- Nach **3 Sekunden** gibt es einen Respawn an einem freien Startpunkt, weit weg von den anderen.
  Danach bist du **2 Sekunden geschützt** (dein Panzer blinkt).
- Kugeln **prallen einmal** an Wänden ab. Achtung: Nach dem Abprallen kann dich auch deine eigene Kugel treffen!
- Höchstens **3 eigene Kugeln** gleichzeitig, mit kurzer Wartezeit zwischen den Schüssen.
- Jede Partie hat eine **neue, zufällige Arena**, die spiegelsymmetrisch und damit fair ist.
- Alle ca. 10 Sekunden erscheint ein **Power-up** (maximal 3 gleichzeitig), jedes wirkt 8 Sekunden:
  - 🛡 **Schild**: fängt einen Treffer ab
  - ⫴ **Schnellfeuer**: kürzere Wartezeit, bis zu 6 Kugeln gleichzeitig
  - ⚡ **Tempo**: schnelleres Fahren und Drehen

### Spielmodi

- **Alle gegen alle**: Jeder spielt für sich.
- **2 Teams (zufällig)**: Die Spieler werden zufällig auf Team **Cyan** und Team **Orange** verteilt
  (mindestens 4 Spieler). Mit „Teams neu mischen“ kann der Host neu auslosen.
  Jeder behält seine Farbe, das Team erkennt man am Ring unter dem Panzer und an der Farbe des Namensschilds.
  Eigene Teamkollegen können nicht getroffen werden.

### Siegbedingung

- **Abschüsse**: 5, 10, 15, 20 oder 30 (im Teammodus zählen die Abschüsse des ganzen Teams).
- **Zeitlimit**: 3, 5 oder 10 Minuten. Wer am Ende die meisten Abschüsse hat, gewinnt.

### Sonstiges

- Wer während einer laufenden Partie die Seite öffnet, sieht „Spiel läuft, bitte warten“
  und kann danach der Lobby beitreten.
- Verlässt jemand die Partie, verschwindet sein Panzer, seine Punkte bleiben in der Wertung.
- Verlässt der Host die Lobby, wird automatisch der nächste Spieler Host.

---

## Projektstruktur

```
tank-arena/
├── Tank Arena starten.command   Start per Doppelklick (macOS)
├── package.json        Start- und Testbefehle, einzige Abhängigkeit: ws
├── README.md           diese Anleitung
├── server/
│   ├── index.js        HTTP-Server (liefert client/ aus) + WebSocket-Server, zeigt die LAN-Adresse
│   ├── room.js         Lobby: Spieler, Namen, Farben, Host, Einstellungen, Teams, Phasen
│   ├── game.js         autoritative Spielsimulation (60 Ticks/s, 30 Updates/s)
│   ├── map.js          zufällige, symmetrische Arena mit Flood-Fill-Prüfung
│   └── constants.js    alle Spielwerte (Tempo, Kugeln, Power-ups, Farben …)
├── client/
│   ├── index.html      Bildschirme: Name, Warten, Lobby, Spiel, Ergebnis
│   ├── style.css       modernes dunkles Design (Glas-Karten, Glow)
│   ├── lobby.js        Verbindung, Lobby-Oberfläche, Ergebnisbildschirm
│   └── game.js         Canvas-Darstellung, Interpolation, Effekte, HUD, Tastatur
└── test/
    └── test.js         automatischer Test mit simulierten Spielern (Bots)
```

### Technik in Kürze

- Der **Server ist autoritativ**: Er berechnet Bewegung, Schüsse, Treffer, Punkte, Power-ups und Respawns.
- Die Clients schicken nur ihre Tasten (als kleine Bitmaske) und zeichnen den Zustand.
- Damit alles flüssig aussieht, zeichnet der Client ca. 70 ms „in der Vergangenheit“ und
  **interpoliert** zwischen zwei Server-Zuständen.
- Die Arena hat die feste logische Größe **1600 × 900** und wird ans Browserfenster angepasst.
- Ein Zustands-Update ist ca. 0,4–0,6 KB groß, bei 8 Spielern also ca. 100–130 KB/s insgesamt.
  Das schafft jedes WLAN problemlos.

---

## Tests

```bash
npm test
```

Der Test startet einen eigenen Server und verbindet bis zu 9 simulierte Spieler (Bots). Geprüft werden:

- Karten: symmetrisch, alle Bereiche erreichbar, Startzonen frei (300 Karten)
- Lobby: leere/doppelte/zu lange Namen, volle Lobby, eindeutige Farben, Farbwechsel, Host-Rechte, Host-Wechsel
- Startbedingungen (2 Spieler bzw. 4 im Teammodus) und gleich große Teams
- Start, gleiche Karte für alle, ca. 30 Updates pro Sekunde
- Fahren, Drehen, Schießen, Kugel-Limit, Abprallen, Lebensdauer der Kugeln
- Treffer, Punkte, Tode, Respawn nach 3 s, Spawnschutz für 2 s
- Power-ups (Schild, Schnellfeuer, Tempo)
- Teammodus: kein Friendly Fire, Teampunkte, Sieg
- Spielende per Abschüssen und per Zeit, Rangliste, „Zurück zur Lobby“ nur durch den Host
- Nachzügler während einer Partie
- Verbindungsabbruch (Punkte bleiben, Ende bei zu wenigen Spielern)
- Last mit 8 Bots: Tickrate, Updaterate und Paketgröße

---

## Problemlösung

### Mitspieler sehen „Verbindung kann nicht hergestellt werden“

Im Fenster des Servers erscheint bei jedem Gerät, das ihn erreicht, die Zeile
`✓ Gerät 192.168.… hat den Server erreicht.` Erscheint sie nicht, kommt die Anfrage gar nicht an.
Dann der Reihe nach prüfen:

1. **Firewall:** Das Startskript prüft die macOS-Firewall und bietet eine Freigabe an.
   Von Hand geht es so: **Systemeinstellungen → Netzwerk → Firewall → Optionen**,
   bei **node** „Eingehende Verbindungen erlauben“ einstellen und „Alle eingehenden Verbindungen blockieren“ ausschalten.
   Zum Test kann die Firewall kurz ganz ausgeschaltet werden.
2. **Richtige Adresse:** Die Adresse aus der Lobby (oben rechts) verwenden, **mit `http://`** am Anfang und **`:3000`** am Ende,
   z. B. `http://192.168.178.23:3000`. Klappt sie nicht, die angezeigten **Alternativen** probieren.
3. **Gleiches WLAN:** Alle Macs müssen im selben Netz sein, nicht einer im Gast-WLAN und einer im normalen WLAN.
4. **Gast-WLAN / Geräteisolation:** Gast-WLANs, Hotel-, Schul- und Firmennetze verbieten oft Verbindungen zwischen Geräten.
   Dann ein normales Heim-WLAN nehmen oder einen **persönlichen Hotspot** vom Handy, mit dem sich alle Macs verbinden.
   Bei der FRITZ!Box die Einstellung „Die unter WLAN angezeigten Geräte dürfen untereinander kommunizieren“ aktivieren.
5. **VPN:** Ein aktives VPN (auf dem Server-Mac oder bei Mitspielern) kann das lokale Netz blockieren. VPN kurz ausschalten.
6. **Test auf dem Server-Mac:** Öffnet die LAN-Adresse (nicht `localhost`) auf dem Server-Mac selbst die Seite,
   läuft der Server richtig, und das Problem liegt an Firewall oder WLAN.


| Problem | Lösung |
|---|---|
| Doppelklick auf die `.command`-Datei: „keine Berechtigung“ | Einmalig im Terminal im Spielordner ausführen: `chmod +x "Tank Arena starten.command"` |
| Der Node.js-Download klappt nicht | Node.js (LTS) von <https://nodejs.org> normal installieren und das Spiel erneut per Doppelklick starten |
| `Port 3000 ist schon belegt` | Läuft der Server schon in einem anderen Terminal? Sonst anderen Port nehmen: `PORT=3001 npm start` |
| Andere Macs können die Seite nicht öffnen | Gleiches WLAN? Firewall-Abfrage erlaubt? (Systemeinstellungen → Netzwerk → Firewall) Gast-WLANs blockieren oft Verbindungen zwischen Geräten. |
| Mehrere Adressen werden angezeigt | Meist ist die erste (WLAN, `en0`) richtig. Sonst die anderen ausprobieren. |
| „Verbindung zum Server verloren“ | Server neu starten und die Seite neu laden. |
| Darstellung ruckelt | Andere Programme/Tabs schließen. Das Spiel benötigt einen aktuellen Browser (Safari 16.2+ oder Chrome 111+). |
| Spielwerte anpassen | Alle Werte (Tempo, Kugeln, Power-up-Dauer …) stehen in `server/constants.js`. |
