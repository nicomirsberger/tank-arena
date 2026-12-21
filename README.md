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
| Mine legen      | ↓ + Leertaste (nur mit Minen-Power-up) |
| Bot-Gehirn an/aus | B (nur im Spiel) |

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
- Alle ca. 10 Sekunden erscheint ein **Power-up** (maximal 3 gleichzeitig), die zeitlich begrenzten wirken 8 Sekunden:
  - 🛡 **Schild**: fängt einen Treffer ab
  - ⫴ **Schnellfeuer**: kürzere Wartezeit, bis zu 6 Kugeln gleichzeitig
  - ⚡ **Tempo**: schnelleres Fahren und Drehen
  - ↩ **Abprall**: eigene Kugeln prallen bis zu 3-mal ab (statt einmal)
  - ◉ **Minen**: 3 Minen, die du mit **↓ + Leertaste** hinter dir ablegst. Eine Mine ist nach 1 s scharf,
    hält 20 s und zerstört jeden Panzer, der sie berührt. Fremde Minen flimmern nur in der Nähe (ca. 80 px).
  - ◌ **Tarnung**: 5 Sekunden fast unsichtbar für die anderen. Ein Schuss enttarnt dich kurz.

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

### Bots und Schwierigkeitsstufen

In der Lobby kann der Host (vor dem Start) Computer-Panzer hinzufügen, entfernen und ihre Stufe ändern.
Bots zählen wie Spieler (höchstens 8 Panzer insgesamt). Tritt ein Mensch einer vollen Lobby bei,
macht der zuletzt hinzugefügte Bot Platz. Verlässt der letzte Mensch die Partie, endet sie.

| Stufe | Verhalten |
|---|---|
| **Rookie** | Regelbot: reagiert langsam (0,5 s), zielt ungenau, weicht nicht aus, nutzt keine Abpraller |
| **Soldat** | Regelbot: reagiert schnell, zielt genau, weicht Kugeln aus, nutzt Abpraller und Power-ups |
| **Spiegel** | Neuronales Netz, das menschliches Spiel nachahmt (Imitationslernen aus allen aufgezeichneten Partien von Menschen) |
| **Elite** | Startet beim Spiegel und lernt aus seinen eigenen Partien: Züge vor einem Abschuss zählen mehr |
| **Adaptiv** | Wechselt während der Partie zwischen Rookie, Soldat, Spiegel und Elite – je nach Kampfverlauf |

**Spiegel** und **Elite** sind in der Lobby erst wählbar („nicht trainiert“), wenn die Dateien
`models/mirror.json` bzw. `models/elite.json` existieren (siehe „Python einrichten“ und „Der CRISP-DM-Ablauf“).
Fehlen oder fehlerhafte Dateien beenden den Server nicht, die Stufen bleiben dann nur gesperrt.
Bots sehen nur, was ein Mensch auch sehen könnte, und steuern über dieselben fünf Tasten.

### Überlebensmodus

Im Modus **Überleben** spielen alle Menschen zusammen gegen Wellen von Bots.
Jeder Mensch hat **3 Leben**, Bots respawnen nicht. Ist eine Welle besiegt, gibt es **5 Sekunden Pause**
(mit einem Power-up), dann kommt die nächste, stärkere Welle. Das Spiel endet, wenn alle Menschen
keine Leben mehr haben. Gewertet wird die Zahl der überstandenen Wellen. Bots musst du dafür nicht
hinzufügen, die Wellen kommen automatisch.

### Bot-Gehirn (Taste B)

Mit **B** blendest du im Spiel das „Gehirn“ der Bots ein: Über jedem Bot siehst du, welche Tasten er gerade drückt,
wie sicher sich das Modell ist und welche Strategie er verfolgt. Noch einmal **B** blendet es wieder aus.

### Aufzeichnung

In der Lobby gibt es den Schalter **„Spiel aufzeichnen“** (standardmäßig an). Jede Partie wird dann als
`data/recordings/JJJJ-MM-TT_HH-MM-SS_<Modus>.jsonl` gespeichert (z. B. `2026-12-18_14-30-05_ffa.jsonl`; bei gleichem Namen kommt `_2` dazu).
Die Datei enthält eine Kopfzeile, alle 6 Ticks (= 10-mal pro Sekunde) einen Spielstand sowie je lebendem Panzer eine Messzeile mit Merkmalen und gedrückten Tasten, dazu Ereignisse und eine Ergebniszeile.
Eine abgebrochene Partie ergibt trotzdem eine gültige Datei.

> **Wichtig:** In `data/recordings/` liegen **deine eigenen Aufzeichnungen**. Sie sind die Trainingsdaten
> für den Spiegel-Bot und lassen sich nicht neu erzeugen. **Nicht löschen!** Der Ordner `data/` steht in
> der `.gitignore` und wird nicht hochgeladen. Der Ordner `models/` entsteht erst durch das Training.

### Fortschrittsseite

Unter **<http://localhost:3000/progress>** (auch über den Link „Fortschritt der Bots“ in der Lobby) zeigt eine Seite
mit Diagrammen, wie gut die Bots geworden sind: Genauigkeit des Spiegels, Siegquote des Elite je Trainingsrunde,
Siegquoten der Stufen gegeneinander und dein Abschuss-Verhältnis (K/D) je Stufe. Die Daten kommen aus `models/progress.json`,
das `evaluate.py` erzeugt. Ohne diese Datei zeigt die Seite einen Hinweis.

---

## Python einrichten (nur fürs Training der Bots)

Das Spiel selbst braucht kein Python. Für Spiegel und Elite wird **Python 3.10 oder neuer** benötigt.
Alles Lernen läuft in Python, Node simuliert nur das Spiel und führt die fertigen Modelle aus.

```bash
python3 -m venv ml/.venv
source ml/.venv/bin/activate        # im Terminal, einmal pro Sitzung
pip install -r ml/requirements.txt
```

**Deinen Spielernamen eintragen:** Damit deine Aufzeichnungen erkannt werden, muss der Name genau so geschrieben sein
wie im Spiel. Zwei Wege:

- dauerhaft: in `ml/tankml/config.py` bei `OWNER_NAME = 'Spieler'` deinen Namen eintragen, oder
- einmalig: den Skripten `--owner "Dein Name"` mitgeben bzw. den Notebooks die Umgebungsvariable
  `TANKML_OWNER="Dein Name"` (z. B. `TANKML_OWNER="Dein Name" jupyter lab`).

Stimmt der Name nicht, nennt das Skript die gefundenen Namen. Es zählen nur Aufzeichnungen von **Menschen**,
Bot-Namen funktionieren nicht als Besitzer.

Die Python-Tests starten mit `npm run ml:test` (nutzt direkt `ml/.venv`, aktivieren ist dafür nicht nötig).

### Der CRISP-DM-Ablauf

Die Notebooks in `ml/notebooks/` folgen dem CRISP-DM-Prozess und werden der Reihe nach bearbeitet:

| Notebook | Phase |
|---|---|
| `01_business_understanding.ipynb` | Ziel und Erfolgskriterien |
| `02_data_understanding.ipynb` | Aufzeichnungen erkunden |
| `03_data_preparation.ipynb` | Merkmale, Aktionen, Train/Val/Test |
| `04_modeling.ipynb` | Spiegel trainieren, Elite lernt aus Selbstspiel |
| `05_evaluation.ipynb` | Turnier der Stufen, Abschuss-Verhältnis |
| `06_deployment.ipynb` | Modelle ins Spiel bringen, `progress.json` |

```bash
source ml/.venv/bin/activate
jupyter lab ml/notebooks
```

- Gibt es noch gar keine Aufzeichnungen, laufen die Notebooks im **Demo-Modus** mit Bot-Daten und schreiben nichts nach `data/` oder `models/`.
  Gibt es Aufzeichnungen, aber keine mit deinem Namen (`OWNER_NAME`), brechen sie mit einer Fehlermeldung ab, die die gefundenen Namen nennt.
- **Notebook 04** überschreibt ein vorhandenes `models/elite.json` **nicht** (`OVERWRITE_ELITE = False`):
  Es schreibt dann `models/elite_notebook.json`. Die Notebooks 05 und 06 verwenden nur `models/elite.json`.
- Notebooks neu erzeugen (falls nötig): `python ml/notebooks/_build.py`.

**Für das Training brauchst du mindestens 3 aufgezeichnete Partien mit deinem Namen – besser deutlich mehr (Planung: ca. 10).**

**Für lange Läufe** gibt es Skripte (im aktivierten venv, im Projektordner):

```bash
# 1. Spiegel aus allen Partien von Menschen -> models/mirror.json
#    (mit --owner "Dein Name" nur aus deinen eigenen Partien)
python ml/scripts/train_mirror.py
# 2. Elite lernt aus Selbstspiel -> models/elite.json (Standard 10 Runden à 200 Partien, ca. 2–3 Min. je Runde;
#    zum Testen: --rounds 2 --matches 20 --bench 10). Eine vorhandene elite.json wird vorher als
#    elite_backup_<Zeit>.json gesichert; Strg+C speichert das beste bisher übernommene Modell.
#    Auch hier lernt er standardmäßig zusätzlich aus allen Partien von Menschen (--owner schränkt ein).
python ml/scripts/train_elite.py
# 3. Turnier und Auswertung -> models/progress.json
python ml/scripts/evaluate.py --owner "Dein Name"
```

Optional: `python ml/scripts/generate_bot_data.py --matches 20` erzeugt Übungsdaten aus Bot-gegen-Bot-Partien
(Standard-Ziel `data/recordings`, mit `--out` einen anderen Ordner wählen, damit deine eigenen Aufzeichnungen
unberührt bleiben). Mit `--with-bots` mischt `train_mirror.py` Zeilen der **Soldat**-Bots (mit kleinem Gewicht) bei.

**Spiegeln:** `train_mirror.py` spiegelt deine Partien automatisch (links/rechts, oben/unten und um 180° gedreht),
aus jeder Partie werden so drei zusätzliche fürs Training. Das Spiel rechnet die Merkmale dafür neu aus; die
gespiegelten Dateien liegen nur kurz in einem Temp-Ordner, `data/` bleibt unverändert. Validierung und Test
bestehen weiter nur aus echten Partien. Mit `--no-mirror` schaltest du das ab; in Notebook 04 heißt der Schalter `MIRROR`.

**Zuletzt gedrückte Tasten:** Seit Merkmalsversion 2 sieht das Modell auch, welche Tasten ca. 0,1 s vorher gedrückt
waren (`prev_left`, `prev_right`, `prev_forward`, `prev_back`, `prev_fire`) – Menschen halten Tasten gedrückt, das
ist der stärkste Hinweis auf die nächste Aktion. Ältere Aufzeichnungen rechnet die Pipeline beim Laden automatisch
um (Kopien in `data/cache/`, die Originale bleiben unverändert). Modelle mit Version 1 lehnt das Spiel ab: neu trainieren.
**Wie der Elite lernt:** In jeder Runde spielt er viele Duelle (Temp-Ordner, nicht `data/`). Jeder seiner Züge bekommt
ein Gewicht aus dem, was in den nächsten 3 Sekunden passiert: vor einem eigenen Abschuss mehr, vor dem eigenen Tod weniger.
Ein neues Netz lernt deine Züge und diese gewichteten Züge. Es wird nur übernommen, wenn es auf festen Testpartien
gegen Soldat und Spiegel mindestens so gut ist, ähnlich oft schießt wie die Menschen (0,5- bis 3-fach) und mindestens
halb so viel fährt wie der Spiegel. Ein Bot, der nur stehen bleibt und schießt, wird so nie übernommen
(Spalte `distPerMatch` = gefahrene Strecke je Partie in Pixeln, Vermerk „fährt zu wenig“). Jede Runde landet in
`models/elite_history.json` und auf der Fortschrittsseite. Wichtige Schalter: `--rounds`, `--matches`, `--bench`, `--workers`.

Ein Neustart des Servers ist nicht nötig: Er lädt die Modelle beim Partiestart und bei „Zurück zur Lobby“ neu,
dann sind Spiegel und Elite in der Lobby wählbar.

---

## Projektstruktur

```
tank-arena/
├── Tank Arena starten.command   Start per Doppelklick (macOS)
├── package.json        Start- und Testbefehle, einzige Abhängigkeit: ws
├── README.md           diese Anleitung
├── server/
│   ├── index.js        HTTP-Server (liefert client/ aus, /progress, /data/progress.json) + WebSocket-Server
│   ├── room.js         Lobby: Spieler, Bots, Namen, Farben, Host, Einstellungen, Teams, Phasen
│   ├── game.js         kleine Brücke auf game/Game.js
│   ├── game/           autoritative Simulation (60 Ticks/s, 30 Updates/s), aufgeteilt in
│   │                   Game, tanks, bullets, powerups, mines, scoring, net und modes/ (ffa, teams, survival)
│   ├── bots/           Bots: view (fairer Blick), features, pathfinding, BotController,
│   │                   levels und policies/ (rules, mlp, adaptive)
│   ├── recording/      Recorder: schreibt Partien als JSONL nach data/recordings/
│   ├── headless/       runner.js: Simulation ohne Netzwerk für Python (stdin/stdout)
│   ├── util/           Zufallsgenerator mit Seed
│   ├── map.js          zufällige, symmetrische Arena mit Flood-Fill-Prüfung
│   └── constants.js    alle Spielwerte (Tempo, Kugeln, Power-ups, Bots, Überleben …)
├── client/
│   ├── index.html      Bildschirme: Name, Warten, Lobby, Spiel, Ergebnis
│   ├── style.css       modernes dunkles Design (Glas-Karten, Glow)
│   ├── lobby.js        Verbindung, Lobby-Oberfläche (inkl. Bots), Ergebnisbildschirm
│   ├── game.js         Start/Stopp und Zeichenschleife des Spiels
│   ├── input.js net.js effects.js render.js hud.js   Tasten, Zustand, Effekte, Canvas, Anzeige
│   ├── brain.js        Bot-Gehirn (Taste B)
│   └── progress.html, progress.js   Fortschrittsseite mit Diagrammen
├── ml/                 Python: Lernen und Auswerten (CRISP-DM)
│   ├── requirements.txt, pytest.ini
│   ├── tankml/         Bibliothek (Einlesen, Erkunden, Aufbereiten, Modell, Export, Simulation, Selbstspiel, Auswertung)
│   ├── scripts/        generate_bot_data, train_mirror, train_elite, evaluate
│   ├── notebooks/      01–06 (CRISP-DM) und _build.py
│   └── tests/          Python-Tests (pytest)
├── data/recordings/    deine Aufzeichnungen (nicht in Git, nicht löschen!)
├── models/             mirror.json, elite.json, progress.json – entsteht durch das Training
└── test/
    ├── test.js         Integrationstest mit simulierten Spielern
    ├── unit/           Unit-Tests (node:test)
    └── fixtures/       kleine Testdaten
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
npm test          # Spiel: Integrationstest + Unit-Tests
npm run ml:test   # Python-Teil (braucht das venv aus „Python einrichten“)
```

`npm test` startet einen eigenen Server und verbindet bis zu 9 simulierte Spieler (Bots). Geprüft werden:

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
- Unit-Tests (`test/unit/`): neue Power-ups, Überlebensmodus, Bots (Regeln, Netz, adaptiv), Aufzeichnung, Headless-Runner
- Fehlende oder defekte Modelldateien, Bots in voller Lobby, Partieende ohne Menschen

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
| Spiegel/Elite sind gesperrt („nicht trainiert“) | `models/mirror.json` bzw. `models/elite.json` fehlt. Erst trainieren (siehe „Der CRISP-DM-Ablauf“), dann „Zurück zur Lobby“ oder den Server neu starten. Ein Modell mit anderer Merkmalsversion wird ebenfalls abgelehnt (neu trainieren). |
| Training: „Keine Daten für Spieler …“ | `--owner` bzw. `OWNER_NAME` stimmt nicht mit dem Namen im Spiel überein. Das Skript nennt die gefundenen Namen. |
| Training: „Für Train/Val/Test werden mindestens 3 Partien benötigt, gefunden: …“ | Die Daten werden partieweise aufgeteilt. Mit deinem Namen müssen mindestens 3 Partien aufgezeichnet sein (besser ca. 10). Weiterspielen, dann erneut trainieren. |
