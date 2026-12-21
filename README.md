# Tank Arena

**Deutsch** · [English](README_eng.md)

[![CI](https://github.com/nicomirsberger/tank-arena/actions/workflows/ci.yml/badge.svg)](https://github.com/nicomirsberger/tank-arena/actions/workflows/ci.yml)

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

**Windows:** Node.js (≥ 18) installieren, dann **`Tank Arena starten.bat`** doppelklicken.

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
Mit **B** zeigt das Spiel über jedem Bot die gedrückten Tasten, die Sicherheit des Netzes und seine Strategie,
bei Modell-Bots (Spiegel, Elite) zusätzlich die **drei wichtigsten Einflussfaktoren** der aktuellen Entscheidung
(Gradient × Eingabe, nach Gruppen zusammengefasst: Gegner in Schusslinie, Wandabstand, Kugel in der Nähe, …; Minen sind kein Merkmal).

### Replays und Zuschauermodus

- **Replays:** <http://localhost:3000/replay> (Link in der Lobby) spielt Partien aus `data/recordings/` und `data/replays/` ab –
  Play/Pause, Tempo 0,5–4×, Zeitleiste. Vergleichs-Replays zweier Bots erzeugt
  `python ml/scripts/record_showcase.py --a mirror --b elite` (`--a`/`--b`: Stufe `rookie`, `soldier`,
  `adaptive`, `mirror`, `elite` oder Pfad zu einem Modell-JSON; Ausgabe in `data/replays/`).
  > Hinweis: Aufnahmen enthalten Spielernamen und sind für alle im WLAN über `/api/recordings` abrufbar.
- **Zuschauermodus:** Lobby-Schalter **„Nur zuschauen“** – die Bots spielen ohne Menschen gegeneinander (nicht im Überlebensmodus).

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
**Ausgeführte Fassungen mit allen Ergebnissen und Grafiken** (auf den echten Aufnahmen gerechnet) liegen als HTML in
[`docs/notebooks/`](docs/notebooks/) – im Browser öffnen, ohne etwas zu installieren. Die `.ipynb` im Repo sind bewusst ohne Ausgaben.

### 1. Business Understanding (`01_business_understanding.ipynb`)

Ziel sind gelernte Gegner, die sich menschlich verhalten (Spiegel) bzw. stärker als die Regelbots sind (Elite).
Erfolgskriterien, festgelegt **vor** dem Training:

| Bot | Kriterium |
|---|---|
| Spiegel | sagt auf unbekannten Testpartien ≥ **60 %** der menschlichen Aktionen richtig voraus |
| Elite | gewinnt ≥ **60 %** der Duelle gegen den Soldaten **und** ≥ 60 % gegen den Spiegel |

Es sind Ziele, keine Stellschrauben: Wird eines verfehlt, wird das berichtet, nicht die Auswertung angepasst.
Zum Vergleich: 18 Aktionen, Raten ergäbe ca. 5 %; die eigentliche Messlatte ist die Basislinie „immer die häufigste Aktion“ (ca. 30 %, meist „vor“).

Zusätzlich zur Genauigkeit wird der **Macro-F1** berichtet (Mittel der F1-Werte über die Aktionen). Grund: Die Klassen
sind stark unbalanciert – „Feuern“ steckt nur in ca. 5 % der Züge. Ein Netz, das nie schießt, erreicht trotzdem hohe
Genauigkeit; der Macro-F1 und der **F1 für Feuern** decken das auf. Für die Modellauswahl ist darum der Macro-F1 maßgeblich.

### 2. Data Understanding (`02_data_understanding.ipynb`)

Mit dem Lobby-Schalter **„Spiel aufzeichnen“** (standardmäßig an) wird jede Partie als
`data/recordings/JJJJ-MM-TT_HH-MM-SS_<Modus>.jsonl` gespeichert: eine Kopfzeile (Karte, Merkmalsnamen, Version),
10-mal pro Sekunde ein Spielstand und **je Panzer eine Messzeile** mit Merkmalsvektor und gedrückten Tasten,
dazu Ereignisse (Schuss, Treffer, Abschuss) und das Ergebnis. Das Notebook zeigt Aktionsverteilung,
Positions-Heatmaps und Unterschiede zwischen Menschen und Bots.

**Datenbestand:** 14 aufgezeichnete Partien von Menschen (Spieler: Nico, Tester, Gast), nach der Bereinigung ca. 14 000 Zeilen.
Dazu 40 Bot-Partien in `data/bot_recordings/` (Soldat-Übungsdaten, nur für die Ablationsstudie).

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

| Teil | Umfang |
|---|---|
| Training | 50 796 Beispiele (inkl. Spiegelungen) |
| Validierung | 596 Zeilen |
| Test (final, nie zur Auswahl genutzt) | 3 Partien, 751 Zeilen |

### 4. Modeling (`04_modeling.ipynb`, `tankml/model.py`, `tankml/selfplay.py`)

**Das Netz** ist ein Mehrschicht-Perzeptron (scikit-learn `MLPClassifier`):

```
68 Merkmale ─► 64 ReLU ─► 64 ReLU ─► 18 Softmax  (Wahrscheinlichkeit je Aktion)
```

Trainiert mit Adam und Kreuzentropie. Alle Hyperparameter stehen zentral in `ml/tankml/config.py`
(`MLP_PARAMS`, `SELFPLAY_PARAMS`, `SEED`) und werden im Modell unter `meta.hyperparams` mitgespeichert.
Die **L2-Regularisierung `alpha = 3`** ist entscheidend: Ohne sie lernt das Netz
die wenigen Partien auswendig und ist auf neuen Partien schlechter als die Basislinie (Hyperparameter-Suche, (64, 64), p 0,5: alpha 0,3 → Macro-F1 0,292, 1 → 0,364, 3 → 0,374, 10 → 0,300).
Im Spiel wird die Aktion **aus der Softmax-Verteilung gezogen** (Temperatur 1), nicht die wahrscheinlichste genommen –
sonst würde der Bot nie schießen, denn „Feuer“ ist fast nie die häufigste Aktion.

**Spiegel = Imitationslernen (Behavioral Cloning):** überwachtes Lernen „Zustand → Aktion des Menschen“.

**Klassengewichte:** Jede Zeile bekommt zusätzlich das Gewicht (n / (k · n_c))^p mit `class_weight_power` p (n Zeilen, k Klassen, n_c Zeilen der eigenen Aktion): 0 = keine Gewichte, 1 = voll balanciert, seltene Aktionen wie Feuern zählen mehr.
Ohne Gewichte (p = 0) sagte das Netz „Feuern“ nie voraus (Genauigkeit ~0,64, aber Macro-F1 ~0,30, F1 Feuern 0).

**Hyperparameter-Suche** (`train_mirror.py --tune --cv`): 36 Kombinationen, 5-fache Kreuzvalidierung **nach Partie**,
ohne die finalen Testpartien (Ergebnis in `models/mirror_tuning.csv`):

| Hyperparameter | Werte | gewählt |
|---|---|---|
| `alpha` | 0,3 · 1 · 3 · 10 | **3** |
| `hidden` | (32,) · (64, 64) · (128, 64) | **(64, 64)** |
| `class_weight_power` | 0 · 0,5 · 1 | **0,5** |

Beste Kombination: CV-Macro-F1 **0,374 ± 0,034** (zur Auswahl genutzt, daher leicht optimistisch); ohne Klassengewichte höchstens 0,331.

**Ablationsstudie** (`ml/scripts/ablation.py`, 5-fache CV ohne Testpartien, `models/ablation.csv`) – was bringt welche Zutat?

| Variante | Macro-F1 | Genauigkeit | Bal. Acc. | F1 Feuern |
|---|---|---|---|---|
| ohne Augmentation | 0,289 ± 0,023 | 0,644 | 0,285 | 0,000 |
| + Spiegelung | 0,302 ± 0,025 | 0,645 | 0,295 | 0,000 |
| + Soldat-Daten 0,1 | 0,272 ± 0,016 | 0,643 | 0,274 | 0,000 |
| + Soldat-Daten 0,3 | 0,268 ± 0,016 | 0,641 | 0,274 | 0,000 |
| **+ halbe Klassengewichte (gewählt)** | **0,374 ± 0,034** | 0,632 | 0,378 | 0,164 |
| + volle Klassengewichte | 0,299 ± 0,019 | 0,491 | 0,428 | 0,236 |

Schluss: Die Spiegelung hilft leicht (innerhalb der Streuung), Soldat-Daten schaden (Bots spielen anders als Menschen) und
werden darum nicht verwendet. Halbe Klassengewichte sind der beste Kompromiss: Volle Gewichte treffen „Feuern“ öfter,
kosten aber zu viel Genauigkeit bei den übrigen Aktionen.

**Lernkurve** (Notebook 04, `models/learning_curve.csv`): Macro-F1 bei wachsendem Anteil der Trainingspartien.

| Anteil Trainingspartien | Partien (Ø) | Macro-F1 (CV) | Genauigkeit |
|---|---|---|---|
| 25 % | 2,6 | 0,307 ± 0,039 | 0,594 |
| 50 % | 4,6 | 0,345 ± 0,020 | 0,622 |
| 75 % | 7,0 | 0,361 ± 0,024 | 0,634 |
| 100 % | 9,0 | 0,374 ± 0,032 | 0,632 |

Die Kurve steigt bis zum Schluss, der Zuwachs wird aber kleiner (+0,038 / +0,016 / +0,013; der letzte Schritt liegt innerhalb der
Streuung): **Mehr menschliche Partien dürften den Spiegel weiter verbessern, eher in kleinen Schritten.**
Das ist der wirksamste nächste Schritt; mehr Bot-Daten helfen dagegen nicht (Ablation).

**Elite = gewichtetes Imitationslernen aus Selbstspiel.** Start ist der Spiegel, dann in jeder Runde:

1. **Spielen:** 200 Duelle à 60 s gegen Rookie, Soldat, Spiegel und den aktuellen Elite im Wechsel (Headless-Runner, parallel).
2. **Bewerten:** Jeder Zug zur Zeit *t* bekommt `G = Σ s · 0,5^((tₑ − t) / 1 s)` über die eigenen Ereignisse der nächsten 3 s
   (Abschuss s = +1, eigener Tod s = −1).
3. **Gewichten:** `w = clip(exp((G − Ḡ) / 0,5), 0, 20)` – Züge vor einem Abschuss zählen mehr, Züge vor dem Tod weniger.
4. **Neu trainieren:** menschliche Züge (Gewicht 1) + die gewichteten Selbstspiel-Züge der letzten 3 Runden (50 % des Gesamtgewichts).
   Die Menschendaten verhindern, dass sich der Bot zu weit von sinnvollem Spiel entfernt. Die Kandidaten werden **ohne Klassengewichte**
   trainiert: Mit Gewichten schossen sie ca. 60-mal je Partie – mehr als das erlaubte Band (s. u.) von höchstens ca. 42 Schüssen je
   60-s-Partie (3 × menschliche ≈ 14/min) – und wurden alle verworfen.
5. **Prüfen (Gate):** 40 feste Testpartien gegen Soldat und Spiegel (immer dieselben Seeds, nie im Training). Übernommen wird nur,
   wenn der Kandidat **mindestens so gut** ist wie der bisherige Elite, **0,5- bis 3-mal so oft schießt** wie Menschen
   und **mindestens halb so weit fährt** wie der Spiegel. Die letzte Regel verhindert die Sackgasse „stehen bleiben und
   dauerfeuern“, in die eine frühere Version (Evolution der Gewichte) geraten war.

### 5. Evaluation (`05_evaluation.ipynb`, `tankml/evaluate.py`, `tankml/metrics.py`, `tankml/elo.py`)

**Spiegel auf 3 unbekannten Testpartien** (`models/mirror_metrics.json`) und zum Vergleich die Kreuzvalidierung. Mit nur 3 Testpartien
(751 Züge) ist der Testwert unsicher; dass er über dem CV-Wert liegt, ist Zufall der Partienauswahl, keine echte Verbesserung.

| Kennzahl | Test (3 Partien) | CV (5 Folds, zur Auswahl genutzt) |
|---|---|---|
| Genauigkeit | 0,585 | 0,632 ± 0,015 |
| Balanced Accuracy | 0,457 | 0,378 ± 0,030 |
| **Macro-F1** | **0,403** | 0,374 ± 0,034 |
| Weighted-F1 | 0,592 | – |
| F1 Drehen | 0,740 | – |
| F1 Fahren | 0,867 | – |
| F1 Feuern | 0,352 | 0,164 ± 0,035 |
| Top-3-Genauigkeit | 0,872 | 0,915 ± 0,009 |
| Log-Loss | 1,254 | – |
| Basislinie (immer „vor“) | 0,292 | – |

Macro-F1 nach scikit-learn-Standard: Mittel über die Aktionen, die im Test vorkommen oder vorhergesagt werden; die Tabelle je
Aktion und die Konfusionsmatrix laufen über alle 18 Aktionen (`labels=range(18)`, `zero_division=0`).
F1 Drehen/Fahren/Feuern bewerten die drei Teilentscheidungen einzeln.

**Abgleich mit Phase 1 (Spiegel):** Das Kriterium „≥ 60 % Genauigkeit“ ist mit **0,585 knapp verfehlt**. Das ist eine bewusste
Abwägung: Das frühere Modell ohne Klassengewichte erreichte ~0,64 Genauigkeit, sagte aber nie „Feuern“ voraus (F1 Feuern 0,
Macro-F1 ~0,30) und schoss im Spiel nur, weil aus der Verteilung gezogen wird. Mit halben Klassengewichten sinkt die Genauigkeit
etwas, dafür steigen Macro-F1 (0,403) und F1 Feuern (0,352) deutlich, und der Bot liegt weit über der Basislinie (0,292).
Im Selbstspiel-Bench erreicht der getunte Spiegel gegen den Soldaten eine Punktquote von 24 % (Sieg = 1, Unentschieden = ½; vorher 6 %);
echte Siege sind seltener (Turnier unten: 1 von 20 Duellen). Genauigkeit allein täuscht bei unbalancierten Klassen.

**Elite:** Turnier aller Stufen gegeneinander, Siegquoten mit 95-%-Konfidenzintervall (Wilson), Verlauf je Trainingsrunde (`models/elite_history.csv`).

Verlauf des letzten Trainings (`models/elite_history.csv`, je 80 Bench-Partien; Werte = Punktquote, Sieg = 1, Unentschieden = ½):

| Runde | gegen Soldat | gegen Spiegel | K/D | Schüsse/Partie | Strecke/Partie | Gate |
|---|---|---|---|---|---|---|
| 0 (Start = Spiegel) | 24 % | 44 % | 0,21 | 37 | 4517 px | – |
| 1–8 | 4–15 % | 35–46 % | 0,08–0,15 | 30–42 | 4790–5400 px | verworfen |
| 9 | 18 % | 51 % | 0,20 | 41 | 4901 px | **übernommen** |
| 10 | 13 % | 39 % | 0,11 | 35 | 4955 px | verworfen |

**Abgleich mit Phase 1 (Elite):** Beide Teilziele sind **nicht erreicht**: „≥ 60 % gegen den Soldaten“ (Turnier: 0 von 20 Siegen) und
„Elite schlägt den Spiegel“. Runde 9 kam nur knapp durch das
Gate (Punktzahl 34,4 % gegen 33,8 %), im unabhängigen Turnier (unten) liegt der Elite sogar unter dem Spiegel. Die Übernahme war
also Rauschen der 80 Bench-Partien. Ursachen: Der getunte Spiegel ist ein viel stärkerer Startpunkt als früher, und
Abschuss-gewichtete Züge aus Selbstspiel enthalten wenig Signal (K/D unter 0,25). Nächste Schritte: strengeres Gate
(mehr Bench-Partien oder Mindestvorsprung), mehr Selbstspiel je Runde, längerer Belohnungshorizont.

**ELO** (`models/elo.csv`): Bradley-Terry-Modell über Rookie, Soldat, Adaptiv, Spiegel, Elite und alle `elite_round_*`;
Soldat = 1000, ein virtuelles Unentschieden gegen den Soldaten stabilisiert die Schätzung, 95-%-Intervalle per Bootstrap.

Ergebnis (`python ml/scripts/evaluate.py --seeds 10 --seconds 60`, je Paar 20 Duelle à 60 s):

| Stufe | ELO | 95-%-Intervall |
|---|---|---|
| Adaptiv | 1015 | 964–1068 |
| Soldat | 1000 | (Anker) |
| Rookie | 784 | 726–828 |
| Spiegel | 753 | 711–788 |
| Elite (= Runde 9) | 711 | 670–748 |
| Runden 0–8 (= Spiegel) | 753 | ~710–790 |

Die gelernten Bots liegen unter den Regel-Bots Soldat und Adaptiv und auf Höhe von Rookie; viele ihrer Duelle enden
unentschieden (Spiegel gegen Elite: 16 von 20). Spiegel und Elite unterscheiden sich nicht signifikant (Intervalle überlappen).

**Generalisierung** (Notebook 05, `models/generalization.csv`): Spiel auf unbekannten Bedingungen – Kartenstile `open` (ohne innere Wände)
und `dense` (doppelt so viele Hindernisse) gegen den Soldaten sowie fremde Gegner `camper` und `random`, Seeds ab 20 000.

Ergebnis (10 Seeds je Szenario, Siegquote / K/D):

| Szenario | Soldat | Spiegel | Elite |
|---|---|---|---|
| Standard gegen Soldat | 30 % / 0,90 | 0 % / 0,25 | 0 % / 0,16 |
| `open` gegen Soldat | 50 % / 1,00 | 0 % / 0,29 | 0 % / 0,11 |
| `dense` gegen Soldat | 40 % / 0,88 | 30 % / 0,32 | 10 % / 0,16 |
| gegen `camper` | 50 % / 0,80 | 10 % / 0,04 | 10 % / 0,04 |
| gegen `random` | 70 % / 2,60 | 10 % / 0,04 | 10 % / 0,03 |

Kein Ausfall auf neuen Karten (Merkmale bleiben gültig, keine Fallbacks), aber die gelernten Bots bleiben auch dort klar
unter dem Soldaten. Gegen die ungewohnten Skript-Gegner sind sie besonders schwach – sie haben nur menschliches Spiel gesehen.
Mit 10 Seeds sind die Quoten grob (± bis zu 30 Prozentpunkte).

**Menschen gegen Bots:** Abschuss-Verhältnis (K/D) je Stufe aus den Aufzeichnungen.

**Inferenzzeit** (`npm run bench`, 3000 Entscheidungen, `models/inference.json`) – je Entscheidung inkl. Sicht und Merkmalen:

| Bot | Mittel | p99 |
|---|---|---|
| Regeln | 18 µs | 77 µs |
| Spiegel | 15 µs | 63 µs |
| Elite | 15 µs | 60 µs |
| Adaptiv (auf Soldat-Stufe) | 17 µs | 74 µs |
| nur Merkmale | 10 µs | – |

Budget: eine Entscheidung alle 6 Ticks = 100 ms (ein Tick 16,7 ms) – die Bots brauchen weniger als 0,1 % davon.

### 6. Deployment (`06_deployment.ipynb`, `tankml/export.py`)

Das Modell wird als JSON exportiert (`format: tank-mlp`): Merkmalsliste, Mittelwert/Standardabweichung, Gewichte und
Biases je Schicht, Merkmalsversion und Metadaten. Das Spiel prüft die Datei beim Laden (Form, Version, Merkmale);
fehlende oder defekte Modelle sperren nur die Stufe, der Server läuft weiter. Modelle werden bei jedem Partiestart
neu geladen, ein Neustart ist nicht nötig. `evaluate.py` schreibt `models/progress.json` für die
**Fortschrittsseite** (<http://localhost:3000/progress>, Link in der Lobby) mit Diagrammen zu allen Kennzahlen.

### Selbst trainieren

Einmalig (Python ≥ 3.10; lokal getestet mit 3.11, CI mit 3.12):

```bash
npm run ml:setup                 # legt ml/.venv an und installiert ml/requirements.txt (macOS, Linux, Windows)
source ml/.venv/bin/activate     # Windows: ml\.venv\Scripts\activate
```

`ml/requirements.txt` ist exakt gepinnt; `ml/requirements-lock.txt` ist das vollständige `pip freeze` (macOS, nur als Referenz).

Dann im aktivierten venv im Projektordner (mindestens 3 aufgezeichnete Partien, besser deutlich mehr):

```bash
python ml/scripts/train_mirror.py --tune --cv   # Spiegel   -> models/mirror.json, mirror_metrics.json, mirror_tuning.csv
python ml/scripts/ablation.py                   # Ablation  -> models/ablation.csv
python ml/scripts/train_elite.py                # Elite     -> models/elite.json   (10 Runden, je 2–3 Min.)
python ml/scripts/evaluate.py                   # Turnier + ELO -> models/progress.json, elo.csv
npm run bench                                   # Inferenzzeit -> models/inference.json
```

Lernkurve (`learning_curve.csv`) und Generalisierung (`generalization.csv`) berechnen die Notebooks 04 und 05; liegen die Dateien schon vor, werden sie nur gelesen (`RECOMPUTE` rechnet neu).

Ohne `--tune` trainiert `train_mirror.py` direkt mit den Werten aus `config.MLP_PARAMS` (ca. 10 s).
Soldat-Übungsdaten für die Ablation: `python ml/scripts/generate_bot_data.py --matches 40 --out data/bot_recordings`.

| Schalter | Wirkung |
|---|---|
| `--owner "Name"` | nur Partien dieses Spielers (Standard: alle Menschen; bei `evaluate.py` der Name für K/D) |
| `--no-mirror` | ohne Spiegel-Augmentation |
| `--with-bots` | (Spiegel) Soldat-Zeilen mit kleinem Gewicht beimischen |
| `--tune`, `--grid-small`, `--cv`, `--k` | (Spiegel) Hyperparameter-Suche (36 bzw. 8 Kombinationen), Kreuzvalidierung nach Partie, Anzahl Folds |
| `--variants`, `--bot-data` | (Ablation) nur bestimmte Varianten, z. B. `none,mirror`; Ordner mit Soldat-Daten |
| `--rounds`, `--matches`, `--bench`, `--workers` | (Elite) Runden, Partien je Runde, Testpartien, parallele Prozesse; zum Ausprobieren `--rounds 2 --matches 20 --bench 10` |

Eine vorhandene `elite.json` wird vorher als `elite_backup_<Zeit>.json` gesichert; Strg+C speichert das beste bisher übernommene Modell.

**Notebooks:** `jupyter lab ml/notebooks`. Sie **lesen vorhandene Ergebnisse** aus `models/` (`mirror_tuning.csv`, `ablation.csv`,
`learning_curve.csv`, `elo.csv`, `generalization.csv`, `inference.json`), statt alles neu zu rechnen. Parameter:

| Parameter | Wirkung |
|---|---|
| `RECOMPUTE` / `TANKML_RECOMPUTE=1` | neu berechnen (ein voller Lauf kann über 30 Min. dauern) |
| `QUICK` / `TANKML_QUICK=1` | winziger Probelauf |
| `ALL_HUMANS` (Standard `True`) | Notebook 04 lernt wie `train_mirror.py` aus allen Menschen-Partien; `False`: nur `OWNER_NAME` |
| `OVERWRITE_MIRROR`, `OVERWRITE_ELITE` (Standard `False`) | vorhandene Modelle nicht überschreiben, sondern `*_notebook.json` schreiben |

`OWNER_NAME` steht in `ml/tankml/config.py` (oder Umgebungsvariable `TANKML_OWNER`). Ohne Aufzeichnungen laufen die Notebooks
im **Demo-Modus** mit Bot-Daten und schreiben nichts nach `data/` oder `models/`.
Neu erzeugen: `python ml/notebooks/_build.py`. Übungsdaten ohne Menschen: `python ml/scripts/generate_bot_data.py --matches 20 --out <Ordner>`.

---

## Projektstruktur

```
server/        Node-Server: autoritative Simulation (60 Ticks/s), Lobby, Aufzeichnung
  bots/        fairer Blick (view), Merkmale (features), Policies: rules, mlp, adaptive
  headless/    runner.js – Simulation ohne Netzwerk für Python
  recording/   Recorder – schreibt Partien als JSONL
  bench/       inference.js – Messung der Inferenzzeit (npm run bench)
client/        Browser: Lobby, Canvas-Darstellung, Bot-Gehirn, Fortschrittsseite, Replay-Player
ml/
  tankml/      io, explore, prepare, augment, model, cv, metrics, selfplay, sim, evaluate, elo, export, config
  scripts/     train_mirror, train_elite, evaluate, ablation, record_showcase, generate_bot_data
  notebooks/   01–06 nach CRISP-DM
  tests/       pytest
models/        mirror.json, elite.json, Kennzahlen (mirror_metrics, ablation, …), Verlauf, progress.json
data/          recordings/ (Trainingsdaten), replays/, bot_recordings/ – nicht im Git
scripts/       setup-ml.js (npm run ml:setup)
.github/       workflows/ci.yml – CI mit Node- und Python-Job
test/          Integrations- und Unit-Tests (node:test)
```

Technik: Clients senden nur ihre Tasten als Bitmaske; der Server berechnet alles und schickt 30 Zustände/s,
der Client interpoliert ca. 70 ms in der Vergangenheit. Alle Spielwerte stehen in `server/constants.js`.

## Tests

```bash
npm test          # Spiel: Integrationstest mit simulierten Spielern + Unit-Tests
npm run ml:test   # Python-Teil (braucht ml/.venv; Windows: ml\.venv\Scripts\python -m pytest ml/tests)
npm run bench     # Inferenzzeit der Bots
```

Die CI (`.github/workflows/ci.yml`) führt bei jedem Push und Pull Request `npm test` (Node-Job) und `pytest` (Python-Job) aus.

## Problemlösung

| Problem | Lösung |
|---|---|
| Mitspieler kommen nicht auf den Server | Adresse mit `http://` und `:3000` verwenden; alle im selben WLAN (kein Gast-WLAN, kein VPN); Firewall: **Systemeinstellungen → Netzwerk → Firewall → Optionen**, „node“ erlauben. Notfalls Handy-Hotspot. Der Server meldet jedes Gerät, das ihn erreicht. |
| `.command`: „keine Berechtigung“ | `chmod +x "Tank Arena starten.command"` |
| Port 3000 belegt | `PORT=3001 npm start` |
| Spiegel/Elite gesperrt („nicht trainiert“) | Modell fehlt oder hat eine alte Merkmalsversion: neu trainieren, dann „Zurück zur Lobby“. |
| „Keine Daten für Spieler …“ | `--owner` bzw. `OWNER_NAME` weicht vom Namen im Spiel ab; die Meldung nennt die gefundenen Namen. |
| „mindestens 3 Partien benötigt“ | Weiterspielen und aufzeichnen, dann erneut trainieren. |

## Mitwirkende

| Person | Rolle |
|---|---|
| Nico Mirsberger | Entwicklung |
| Andre Richter ([github.com/Andreercz](https://github.com/Andreercz)) | Co-Auditor und Mitentwickler |
