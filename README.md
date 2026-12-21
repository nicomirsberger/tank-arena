# Tank Arena

Ein Multiplayer-Panzerspiel für den Browser (2–8 Spieler im selben WLAN) mit Computergegnern,
die aus menschlichem Spiel **gelernt** haben. Ein Mac startet den Server, alle anderen öffnen die angezeigte
Adresse in Safari oder Chrome. Gesteuert wird nur mit der Tastatur.

Der Kern des Projekts ist ein Data-Science-Teil nach **CRISP-DM**: Partien werden aufgezeichnet, in Python
aufbereitet, ein **neuronales Netz** lernt daraus zu spielen (Bot **Spiegel**) und verbessert sich danach im
Selbstspiel weiter (Bot **Elite**). Die fertigen Gewichte laufen direkt im Spiel.

---

## Schnellstart

**Per Doppelklick (empfohlen):** Projekt als ZIP herunterladen, entpacken und im Ordner
**`Tank Arena starten.command`** doppelklicken. Das Skript lädt bei Bedarf Node.js in den Spielordner
(`.node`, am System ändert sich nichts), installiert `ws` und öffnet das Spiel im Browser.

> Beim ersten Mal blockiert macOS die Datei eventuell: **Systemeinstellungen → Datenschutz & Sicherheit →
> Dennoch öffnen**. Fragt macOS, ob „node“ eingehende Verbindungen annehmen darf: **Erlauben**.

**Per Terminal** (Node.js ≥ 18):

```bash
npm install
npm start          # zeigt z. B. http://192.168.178.23:3000 für die Mitspieler
```

Die Adresse für Mitspieler steht auch oben rechts in der Lobby (**Kopieren**). Beenden: Terminal-Fenster schließen bzw. **Ctrl + C**.

---

## Das Spiel in Kürze

| Aktion | Tasten |
|---|---|
| Drehen / Fahren | ← → ↑ ↓ oder W A S D |
| Schießen | Leertaste (halten = Dauerfeuer) |
| Mine legen | ↓ + Leertaste (mit Minen-Power-up) |
| Bot-Gehirn an/aus | B |

- Ein Treffer zerstört einen Panzer; Respawn nach 3 s mit 2 s Schutz. Kugeln prallen einmal ab (auch auf dich selbst).
- Jede Partie hat eine neue, zufällige, spiegelsymmetrische Arena (1600 × 900).
- Power-ups: Schild, Schnellfeuer, Tempo, Abprall, Minen, Tarnung.
- Modi: **Alle gegen alle**, **2 Teams**, **Überleben** (alle Menschen gegen immer stärkere Bot-Wellen, 3 Leben).
- Sieg nach Abschüssen (5–30) oder Zeitlimit (3–10 Min.).

### Bots

| Stufe | Art | Verhalten |
|---|---|---|
| **Rookie** | Regeln | reagiert langsam, zielt ungenau |
| **Soldat** | Regeln | reagiert schnell, zielt genau, weicht aus, nutzt Abpraller und Power-ups |
| **Spiegel** | neuronales Netz | ahmt nach, wie Menschen spielen (Imitationslernen) |
| **Elite** | neuronales Netz | startet beim Spiegel und lernt aus eigenen Partien weiter |
| **Adaptiv** | Mischung | prüft alle 30 s den Spielstand und wechselt eine Stufe hoch/runter, wenn Menschen oder Bots 2 Abschüsse vorn liegen |

Alle Bots sehen nur, was ein Mensch auch sehen könnte, und steuern über dieselben fünf Tasten.
Spiegel und Elite sind in der Lobby erst wählbar, wenn `models/mirror.json` bzw. `models/elite.json` existieren.
Mit **B** zeigt das Spiel über jedem Bot die gedrückten Tasten, die Sicherheit des Netzes und seine Strategie.

---

## Maschinelles Lernen nach CRISP-DM

Alles Lernen läuft in **Python** (numpy, pandas, scikit-learn, matplotlib). Node.js simuliert nur das Spiel und
rechnet am Ende den Vorwärtsdurchlauf des fertigen Netzes in reinem JavaScript (`server/bots/policies/mlp.js`).
Python und Spiel sind über den **Headless-Runner** (`server/headless/runner.js`) verbunden: Er spielt Partien ohne
Netzwerk viel schneller als Echtzeit und wird per JSON-Zeilen über stdin/stdout gesteuert.

```
 Spiel (Node)                       Python (ml/)                               Spiel (Node)
 Partie spielen ──► data/recordings ──► aufbereiten ──► MLP trainieren ──► models/*.json ──► Bot spielt
                       *.jsonl            (tankml)      (scikit-learn)                     (mlp.js)
                                                 ▲                │
                                                 └── Selbstspiel ◄┘  (Headless-Runner, nur Elite)
```

Die Notebooks in `ml/notebooks/` bilden die sechs Phasen ab; die Logik liegt in der Bibliothek `ml/tankml/`.

### 1. Business Understanding (`01_business_understanding.ipynb`)

Ziel sind gelernte Gegner, die sich menschlich verhalten (Spiegel) bzw. stärker als die Regelbots sind (Elite).
Erfolgskriterien, festgelegt **vor** dem Training:

| Bot | Kriterium |
|---|---|
| Spiegel | sagt auf unbekannten Testpartien ≥ **60 %** der menschlichen Aktionen richtig voraus |
| Elite | gewinnt ≥ **60 %** der Duelle gegen den Soldaten **und** ≥ 60 % gegen den Spiegel |

Es sind Ziele, keine Stellschrauben: Wird eines verfehlt, wird das berichtet, nicht die Auswertung angepasst.
Zum Vergleich: 18 Aktionen, Raten ergäbe ca. 5 %; die eigentliche Messlatte ist die Basislinie „immer die häufigste Aktion“ (ca. 30 %, meist „vor“).

### 2. Data Understanding (`02_data_understanding.ipynb`)

Mit dem Lobby-Schalter **„Spiel aufzeichnen“** (standardmäßig an) wird jede Partie als
`data/recordings/JJJJ-MM-TT_HH-MM-SS_<Modus>.jsonl` gespeichert: eine Kopfzeile (Karte, Merkmalsnamen, Version),
10-mal pro Sekunde ein Spielstand und **je Panzer eine Messzeile** mit Merkmalsvektor und gedrückten Tasten,
dazu Ereignisse (Schuss, Treffer, Abschuss) und das Ergebnis. Das Notebook zeigt Aktionsverteilung,
Positions-Heatmaps und Unterschiede zwischen Menschen und Bots.

> `data/recordings/` sind die Trainingsdaten und lassen sich nicht neu erzeugen: **nicht löschen**. `data/` ist nicht im Git.

**Merkmale (68 Stück, `server/bots/features.js`)** – alles relativ zum eigenen Panzer und auf ca. [-1, 1] skaliert:

| Gruppe | Inhalt |
|---|---|
| Eigener Panzer (13) | Position, Blickrichtung (cos/sin), Schutz, aktive Power-ups, Waffe bereit, Kugeln frei |
| 2 nächste Gegner (je 7) | Richtung, Entfernung, freie Schusslinie, zielt auf mich, Schild, vorhanden |
| 8 Wandstrahlen | Abstand zur nächsten Wand in 8 Richtungen |
| 3 nächste Kugeln (je 6) | relative Position und Geschwindigkeit, gefährlich, vorhanden |
| Power-up (10) | Richtung, Entfernung, Typ |
| Vorige Tasten (5) | `prev_left`, `prev_right`, `prev_forward`, `prev_back`, `prev_fire` (ca. 0,1 s vorher) |

Die vorigen Tasten sind der stärkste Einzelhinweis, denn Menschen halten Tasten gedrückt.
Ändert sich die Merkmalsliste, steigt `FEATURES_VERSION`; ältere Aufzeichnungen werden beim Laden automatisch neu
berechnet (Kopien in `data/cache/`), Modelle mit alter Version lehnt das Spiel ab.

**Zielgröße:** eine von **18 Aktionen** = Drehen (keins/links/rechts) × Fahren (keins/vor/zurück) × Feuern (ja/nein),
Index `turn*6 + move*2 + fire`.

### 3. Data Preparation (`03_data_preparation.ipynb`, `tankml/prepare.py`, `tankml/augment.py`)

- **Auswahl:** Standardmäßig zählen **alle Partien von Menschen**; mit `--owner "Name"` nur die eines Spielers. Bot-Zeilen nie (außer optional `--with-bots`, nur Soldat, Gewicht 0,3).
- **Ausrichten:** Eine Messzeile entsteht *nach* dem Tastendruck – ein Schuss stünde schon in den Merkmalen („Waffe lädt nach“). Darum wird jede Aktion mit dem Zustand der *vorherigen* Zeile gepaart, so wie der Bot im Spiel vor seiner Aktion entscheidet.
- **Bereinigen:** tote und spawn-geschützte Zeilen raus, Leerlauf über 2 s auf 0,5 s gekürzt, NaN entfernt, konstante Merkmale weggelassen.
- **Split nach Partie** (70 / 10 / 20 % Train / Val / Test), nie innerhalb einer Partie – sonst wären benachbarte, fast gleiche Zeilen in Training und Test.
- **Augmentation durch Spiegeln:** Die Arena ist symmetrisch, also wird jede Trainingspartie links/rechts, oben/unten und um 180° gespiegelt (×4 Daten). Das Spiel berechnet die Merkmale dafür neu, links/rechts-Drehungen werden getauscht. Validierung und Test bleiben echte Partien.
- **Standardisieren** mit Mittelwert und Standardabweichung des Trainings; beide wandern mit ins Modell.

### 4. Modeling (`04_modeling.ipynb`, `tankml/model.py`, `tankml/selfplay.py`)

**Das Netz** ist ein Mehrschicht-Perzeptron (scikit-learn `MLPClassifier`):

```
68 Merkmale ─► 64 ReLU ─► 64 ReLU ─► 18 Softmax  (Wahrscheinlichkeit je Aktion)
```

Trainiert mit Adam und Kreuzentropie; die **L2-Regularisierung `alpha = 3`** ist entscheidend: Ohne sie lernt das Netz
die wenigen Partien auswendig und ist auf neuen Partien schlechter als die Basislinie (Kreuzvalidierung: alpha 0,0001 → 25 %, 3 → 35 %).
Im Spiel wird die Aktion **aus der Softmax-Verteilung gezogen** (Temperatur 1), nicht die wahrscheinlichste genommen –
sonst würde der Bot nie schießen, denn „Feuer“ ist fast nie die häufigste Aktion.

**Spiegel = Imitationslernen (Behavioral Cloning):** überwachtes Lernen „Zustand → Aktion des Menschen“.

**Elite = gewichtetes Imitationslernen aus Selbstspiel.** Start ist der Spiegel, dann in jeder Runde:

1. **Spielen:** 200 Duelle à 60 s gegen Rookie, Soldat, Spiegel und den aktuellen Elite im Wechsel (Headless-Runner, parallel).
2. **Bewerten:** Jeder Zug zur Zeit *t* bekommt `G = Σ s · 0,5^((tₑ − t) / 1 s)` über die eigenen Ereignisse der nächsten 3 s
   (Abschuss s = +1, eigener Tod s = −1).
3. **Gewichten:** `w = clip(exp((G − Ḡ) / 0,5), 0, 20)` – Züge vor einem Abschuss zählen mehr, Züge vor dem Tod weniger.
4. **Neu trainieren:** menschliche Züge (Gewicht 1) + die gewichteten Selbstspiel-Züge der letzten 3 Runden (50 % des Gesamtgewichts).
   Die Menschendaten verhindern, dass sich der Bot zu weit von sinnvollem Spiel entfernt.
5. **Prüfen (Gate):** 40 feste Testpartien gegen Soldat und Spiegel (immer dieselben Seeds, nie im Training). Übernommen wird nur,
   wenn der Kandidat **mindestens so gut** ist wie der bisherige Elite, **0,5- bis 3-mal so oft schießt** wie Menschen
   und **mindestens halb so weit fährt** wie der Spiegel. Die letzte Regel verhindert die Sackgasse „stehen bleiben und
   dauerfeuern“, in die eine frühere Version (Evolution der Gewichte) geraten war.

### 5. Evaluation (`05_evaluation.ipynb`, `tankml/evaluate.py`)

- **Spiegel:** Genauigkeit und Top-3-Genauigkeit auf den Testpartien, Konfusionsmatrix der 18 Aktionen, Vergleich mit der Basislinie.
- **Elite:** Turnier aller Stufen gegeneinander, Siegquoten mit 95-%-Konfidenzintervall (Wilson), Verlauf je Trainingsrunde (`models/elite_history.csv`).
- **Menschen gegen Bots:** Abschuss-Verhältnis (K/D) je Stufe aus den Aufzeichnungen.
- Abgleich mit den Kriterien aus Phase 1 – ehrlich, auch wenn sie verfehlt werden.

Aktueller Stand (10 Partien von Menschen): Spiegel **64 %** Testgenauigkeit (Basislinie 31 %, Top-3 93 %) – Ziel erreicht.
Der Elite fährt und spielt menschenähnlich, ist aber nur knapp stärker als der Spiegel und verliert noch klar gegen den
Soldaten – Ziel nicht erreicht. Hauptgrund ist die kleine Datenmenge; mehr Partien und erneutes Training sind der nächste Schritt.

### 6. Deployment (`06_deployment.ipynb`, `tankml/export.py`)

Das Modell wird als JSON exportiert (`format: tank-mlp`): Merkmalsliste, Mittelwert/Standardabweichung, Gewichte und
Biases je Schicht, Merkmalsversion und Metadaten. Das Spiel prüft die Datei beim Laden (Form, Version, Merkmale);
fehlende oder defekte Modelle sperren nur die Stufe, der Server läuft weiter. Modelle werden bei jedem Partiestart
neu geladen, ein Neustart ist nicht nötig. `evaluate.py` schreibt `models/progress.json` für die
**Fortschrittsseite** (<http://localhost:3000/progress>, Link in der Lobby) mit Diagrammen zu allen Kennzahlen.

### Selbst trainieren

Einmalig (Python ≥ 3.10):

```bash
python3 -m venv ml/.venv
source ml/.venv/bin/activate
pip install -r ml/requirements.txt
```

Dann im aktivierten venv im Projektordner (mindestens 3 aufgezeichnete Partien, besser deutlich mehr):

```bash
python ml/scripts/train_mirror.py      # Spiegel  -> models/mirror.json  (ca. 10 s)
python ml/scripts/train_elite.py       # Elite    -> models/elite.json   (10 Runden, je 2–3 Min.)
python ml/scripts/evaluate.py          # Turnier  -> models/progress.json
```

| Schalter | Wirkung |
|---|---|
| `--owner "Name"` | nur Partien dieses Spielers (Standard: alle Menschen; bei `evaluate.py` der Name für K/D) |
| `--no-mirror` | ohne Spiegel-Augmentation |
| `--with-bots` | (Spiegel) Soldat-Zeilen mit kleinem Gewicht beimischen |
| `--rounds`, `--matches`, `--bench`, `--workers` | (Elite) Runden, Partien je Runde, Testpartien, parallele Prozesse; zum Ausprobieren `--rounds 2 --matches 20 --bench 10` |

Eine vorhandene `elite.json` wird vorher als `elite_backup_<Zeit>.json` gesichert; Strg+C speichert das beste bisher übernommene Modell.

**Notebooks:** `jupyter lab ml/notebooks`. Sie verwenden die Partien des Spielers `OWNER_NAME` aus `ml/tankml/config.py`
(oder Umgebungsvariable `TANKML_OWNER`). Ohne Aufzeichnungen laufen sie im **Demo-Modus** mit Bot-Daten und schreiben
nichts nach `data/` oder `models/`. Notebook 04 überschreibt `models/elite.json` nicht (`OVERWRITE_ELITE = False`).
Neu erzeugen: `python ml/notebooks/_build.py`. Übungsdaten ohne Menschen: `python ml/scripts/generate_bot_data.py --matches 20 --out <Ordner>`.

---

## Projektstruktur

```
server/        Node-Server: autoritative Simulation (60 Ticks/s), Lobby, Aufzeichnung
  bots/        fairer Blick (view), Merkmale (features), Policies: rules, mlp, adaptive
  headless/    runner.js – Simulation ohne Netzwerk für Python
  recording/   Recorder – schreibt Partien als JSONL
client/        Browser: Lobby, Canvas-Darstellung, Bot-Gehirn, Fortschrittsseite
ml/
  tankml/      io, explore, prepare, augment, model, selfplay, sim, evaluate, export
  scripts/     train_mirror, train_elite, evaluate, generate_bot_data
  notebooks/   01–06 nach CRISP-DM
  tests/       pytest
models/        mirror.json, elite.json, Verlauf, progress.json
data/          recordings/ (Trainingsdaten, nicht im Git)
test/          Integrations- und Unit-Tests (node:test)
```

Technik: Clients senden nur ihre Tasten als Bitmaske; der Server berechnet alles und schickt 30 Zustände/s,
der Client interpoliert ca. 70 ms in der Vergangenheit. Alle Spielwerte stehen in `server/constants.js`.

## Tests

```bash
npm test          # Spiel: Integrationstest mit simulierten Spielern + Unit-Tests
npm run ml:test   # Python-Teil (braucht ml/.venv)
```

## Problemlösung

| Problem | Lösung |
|---|---|
| Mitspieler kommen nicht auf den Server | Adresse mit `http://` und `:3000` verwenden; alle im selben WLAN (kein Gast-WLAN, kein VPN); Firewall: **Systemeinstellungen → Netzwerk → Firewall → Optionen**, „node“ erlauben. Notfalls Handy-Hotspot. Der Server meldet jedes Gerät, das ihn erreicht. |
| `.command`: „keine Berechtigung“ | `chmod +x "Tank Arena starten.command"` |
| Port 3000 belegt | `PORT=3001 npm start` |
| Spiegel/Elite gesperrt („nicht trainiert“) | Modell fehlt oder hat eine alte Merkmalsversion: neu trainieren, dann „Zurück zur Lobby“. |
| „Keine Daten für Spieler …“ | `--owner` bzw. `OWNER_NAME` weicht vom Namen im Spiel ab; die Meldung nennt die gefundenen Namen. |
| „mindestens 3 Partien benötigt“ | Weiterspielen und aufzeichnen, dann erneut trainieren. |
