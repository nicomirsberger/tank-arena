#!/usr/bin/env python3
"""Erzeugt die sechs CRISP-DM-Notebooks (ohne Ausgaben) aus Python-Quelltext.

Aufruf:  python notebooks/_build.py
"""
from pathlib import Path

import nbformat
from nbformat.v4 import new_code_cell, new_markdown_cell, new_notebook

OUT = Path(__file__).resolve().parent

# ---------------------------------------------------------------- gemeinsame Zellen

SETUP = '''\
# Setup: den Ordner ml/ in den Suchpfad aufnehmen, damit `import tankml` funktioniert
import os
import sys
import tempfile
import warnings
from pathlib import Path

ML_DIR = Path.cwd().resolve()
if not (ML_DIR / 'tankml').is_dir():      # Notebook liegt in ml/notebooks/
    ML_DIR = ML_DIR.parent
sys.path.insert(0, str(ML_DIR))

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from tankml import config

pd.set_option('display.width', 140)
pd.set_option('display.max_columns', 20)
'''

PARAMS = '''\
# Parameter: hier einstellen. Umgebungsvariablen überschreiben die Voreinstellung
# (der automatische Test benutzt sie, damit keine echten Daten/Modelle verändert werden).
QUICK = os.environ.get('TANKML_QUICK') == '1'        # True = winziger Probelauf (Minuten statt Stunden)
OWNER_NAME = os.environ.get('TANKML_OWNER', config.OWNER_NAME)   # eigener Spielername im Spiel
RECORDINGS_DIR = Path(os.environ.get('TANKML_RECORDINGS_DIR', config.RECORDINGS_DIR))
MODELS_DIR = Path(os.environ.get('TANKML_MODELS_DIR', config.MODELS_DIR))
'''

# Daten laden (ab Notebook 02). Demo-Modus mit Bot-Daten nur, wenn es überhaupt keine Aufnahmen gibt.
LOAD = '''\
from tankml.demo import load_or_demo
from tankml.prepare import bot_rows

# Gibt es Aufnahmen, aber keine von OWNER_NAME, bricht diese Zelle mit einer Fehlermeldung ab
# (sie nennt die gefundenen Namen). Dann OWNER_NAME in der Parameterzelle bzw. in tankml/config.py korrigieren.
recs, df, owner_df, DEMO = load_or_demo(RECORDINGS_DIR, OWNER_NAME)
if DEMO:
    print(f'HINWEIS (Demo-Modus): Im Ordner {RECORDINGS_DIR} gibt es noch keine Aufnahmen. Die Notebooks laufen mit '
          f'Bot-Daten (Temp-Ordner); der Bot auf Platz 1 steht stellvertretend für den Besitzer "{OWNER_NAME}". '
          f'Die Ergebnisse sind nur zum Ausprobieren gedacht, nicht für die Abgabe.')
    if 'TANKML_MODELS_DIR' not in os.environ:       # echte Modelle niemals mit Demo-Modellen überschreiben
        MODELS_DIR = Path(tempfile.gettempdir()) / 'tankml_demo_models'
bots_df = bot_rows(df)      # mögliche Zusatzdaten: nur Zeilen der Soldat-Bots
print(f'{len(recs)} Partien, {len(df)} Samples, davon {len(owner_df)} vom Besitzer. Modelle: {MODELS_DIR}')
'''


def head(title, intro):
    return new_markdown_cell(f'{title}\n\n{intro}')


def standard_start(title, intro, with_data=True, extra_params=''):
    cells = [head(title, intro),
             new_markdown_cell('## Vorbereitung\n\nDie erste Zelle richtet den Python-Pfad ein, die zweite enthält '
                               'die Parameter (`QUICK = True` bedeutet: nur ein winziger Probelauf).'),
             new_code_cell(SETUP), new_code_cell(PARAMS + extra_params)]
    if with_data:
        cells += [new_markdown_cell('Jetzt werden die Aufnahmen geladen. Gibt es noch gar keine Aufnahmen, '
                                    'benutzt das Notebook Bot-Daten und sagt das deutlich (Demo-Modus). Gibt es Aufnahmen, '
                                    'aber keine von `OWNER_NAME`, bricht es mit einer Fehlermeldung ab: Dann ist der Name '
                                    'falsch geschrieben.'),
                  new_code_cell(LOAD)]
    return cells


def save(name, cells):
    nb = new_notebook(cells=cells)
    nb.metadata['kernelspec'] = {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'}
    nb.metadata['language_info'] = {'name': 'python'}
    nbformat.validate(nb)
    nbformat.write(nb, OUT / name)


# ---------------------------------------------------------------- 01 Geschäftsverständnis

def nb01():
    c = standard_start(
        '# Phase 1: Geschäftsverständnis (Business Understanding)',
        'Dieses Notebook gehört zu einer Reihe von sechs Notebooks, die den CRISP-DM-Prozess (Cross Industry '
        'Standard Process for Data Mining) am Beispiel unserer lernenden Panzer-Bots durchgehen: '
        '01 Geschäftsverständnis, 02 Datenverständnis, 03 Datenaufbereitung, 04 Modellierung, 05 Evaluation, '
        '06 Bereitstellung.', with_data=False)
    c += [
        new_markdown_cell('''\
## Ziel

Im Spiel sollen Computergegner in fünf Schwierigkeitsstufen auftreten: **Rookie**, **Soldat**, **Mirror**, **Elite** und **Adaptiv**.
Rookie und Soldat sind von Hand geschriebene Regeln. Interessant für Data Science sind die beiden gelernten Stufen:

* **Mirror** lernt aus den Aufnahmen der eigenen Spielweise (Nachahmungslernen, *Imitation Learning*). Er soll sich so verhalten wie der Besitzer.
* **Elite** startet beim Mirror und lernt aus seinen eigenen Partien: Züge vor einem Abschuss zählen mehr, Züge vor dem eigenen Tod weniger (*gewichtetes Nachahmungslernen aus Selbstspiel*).

Die gesamte Datenanalyse und das Training laufen in **Python** (numpy, pandas, scikit-learn, matplotlib). Das Spiel selbst (Node.js)
simuliert nur und führt am Ende die fertigen Gewichte aus.

## Erfolgskriterien

| Bot | Kriterium |
|---|---|
| Mirror | Er sagt auf bisher unbekannten Testpartien mindestens **60 %** der Aktionen des Besitzers richtig voraus. |
| Elite | Er gewinnt mindestens **60 %** der Duelle gegen den **Soldaten** und mindestens **60 %** gegen den **Mirror**. |

Das sind **Ziele, keine harten Grenzen**: Wenn wir sie verfehlen, ist das ein Ergebnis, das wir ehrlich berichten und erklären,
kein Grund, die Auswertung zu ändern. Zum Vergleich: Es gibt 18 Aktionen, reines Raten liefe auf etwa 5 % hinaus, und "immer die häufigste Aktion"
(die Basislinie, siehe Notebook 04) ist die eigentliche Messlatte für den Mirror.'''),
        new_markdown_cell('''\
## Rahmenbedingungen

* Das Spiel läuft mit 60 Simulationsschritten pro Sekunde; ein Bot entscheidet alle 6 Schritte (100 ms) und sieht nur das, was ein Mensch auch sieht.
* Bots drücken dieselben 5 Tasten wie Menschen (Drehen links/rechts, Fahren vor/zurück, Feuer). Daraus ergeben sich **18 Aktionen**.
* Nur die Pakete `numpy`, `pandas`, `matplotlib`, `scikit-learn` (kein PyTorch). Das Netz ist ein kleines MLP (mehrschichtiges Perzeptron), das im Spiel in wenigen Zeilen JavaScript ausgeführt wird.
* Eigene Daten sind knapp (man spielt nur begrenzt viel). Deshalb: sauber nach Partien trennen und Bot-Daten höchstens als Zusatz verwenden.
* Datenschutz: Aufnahmen bleiben lokal im Ordner `data/` (von Git ignoriert).

## Projektplan

| Notebook | Phase | Ergebnis |
|---|---|---|
| 01 | Geschäftsverständnis | Ziele und Kriterien (dieses Notebook) |
| 02 | Datenverständnis | Überblick und Qualität der Aufnahmen |
| 03 | Datenaufbereitung | sauberer Trainings-, Validierungs- und Testdatensatz |
| 04 | Modellierung | Mirror-Modell (Training) und Elite-Modell (Lernen aus Selbstspiel) |
| 05 | Evaluation | Genauigkeit, Turnier, Abgleich mit den Kriterien, `progress.json` |
| 06 | Bereitstellung | Export, Prüfung, Einsatz im Spiel |

Der Ablauf ist ein Kreislauf: Ergebnisse aus der Evaluation führen oft zurück zur Datenaufbereitung (z. B. mehr spielen, anders bereinigen).'''),
        new_markdown_cell('## Datenquellen\n\n'
                          '1. **Aufnahmen des Besitzers** (`data/recordings/*.jsonl`): Das Spiel schreibt je Partie eine Datei. '
                          'Jede Zeile ist ein Messwert (Merkmale und gewählte Aktion alle 100 ms), ein Schnappschuss, ein Ereignis oder das Ergebnis.\n'
                          '2. **Bot-Aufnahmen** (`ml/scripts/generate_bot_data.py`): Bot gegen Bot im Headless-Runner, optional als Zusatzdaten.\n'
                          '3. **Simulator** (`tankml.sim`): Der Headless-Runner spielt Partien ohne Grafik, schneller als in Echtzeit. '
                          'Er liefert die Spiele für das Selbstspiel und das Turnier.\n\n'
                          'Die folgende Zelle zeigt, was auf dieser Maschine vorhanden ist.'),
        new_code_cell('''\
files = sorted(RECORDINGS_DIR.glob('*.jsonl')) if RECORDINGS_DIR.is_dir() else []
print(f'Aufnahmeordner: {RECORDINGS_DIR}')
print(f'Gefundene Aufnahmen: {len(files)}')
print(f'Name des Besitzers (OWNER_NAME): {OWNER_NAME!r}')
print('Aktionen (Index -> Bedeutung):')
for i, label in enumerate(config.ACTION_LABELS):
    print(f'  {i:2d} = {label}')'''),
        new_markdown_cell('''\
## Fazit dieser Phase

Das Problem ist ein **Klassifikationsproblem** (Merkmale -> eine von 18 Aktionen) für den Mirror – und für den Elite ebenfalls, nur mit **Gewichten aus dem Spielerfolg**: Züge, auf die ein Abschuss folgt, zählen mehr (Belohnung als Gewicht).
Als Nächstes schauen wir uns die Daten an (Notebook 02).'''),
    ]
    save('01_business_understanding.ipynb', c)


# ---------------------------------------------------------------- 02 Datenverständnis

def nb02():
    c = standard_start('# Phase 2: Datenverständnis (Data Understanding)',
                       'Wir laden die Aufnahmen und verschaffen uns einen Überblick: Wie viele Daten gibt es, '
                       'wie unterscheidet sich der Besitzer von den Bots und wie gut sind die Daten?')
    c += [
        new_markdown_cell('## Überblick über die Partien\n\n`summary_table` zeigt eine Zeile pro Partie (Modus, Spielerzahl, Dauer, Anzahl Messwerte).'),
        new_code_cell('''\
from tankml.explore import (action_distribution, plot_action_distribution, plot_feature_hist,
                            plot_position_heatmap, quality_report, summary_table)

# Hilfsspalte nur für dieses Notebook (kein Trainingsmerkmal): Besitzer oder Bot?
df['gruppe'] = np.where(df['name'] == OWNER_NAME, 'Besitzer', 'Bots')

summary = summary_table(recs)
display(summary)
print('Gesamtdauer:', round(summary['Dauer (s)'].sum(), 1), 'Sekunden')'''),
        new_markdown_cell('## Aktionsverteilung: Besitzer gegen Bots\n\n'
                          'Wie oft wird welche der 18 Aktionen gewählt? Ein Mensch fährt und schießt anders als eine Regel-KI. '
                          'Ist eine Aktion fast nie vertreten, kann das Modell sie kaum lernen.'),
        new_code_cell('''\
display(action_distribution(df, by='gruppe').round(3))
fig, ax = plt.subplots(figsize=(11, 4))
plot_action_distribution(df, ax, by='gruppe')
ax.set_title('Verteilung der Aktionen: Besitzer und Bots')
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('## Wo hält sich der Besitzer auf?\n\n'
                          'Die Heatmap zählt aus den Schnappschüssen, wo der Panzer des Besitzers war. '
                          'Helle Bereiche sind Lieblingsplätze, z. B. hinter Mauern.'),
        new_code_cell('''\
fig, ax = plt.subplots(figsize=(8, 4.7))
plot_position_heatmap(recs, OWNER_NAME, ax)
plt.show()'''),
        new_markdown_cell('## Verteilung einzelner Merkmale\n\n'
                          'Jeder Messwert besteht aus vielen Merkmalen (Entfernungen zu Gegnern, 8 Strahlen zu den Wänden, Geschosse, Power-Ups ...), '
                          'dazu die **zuletzt gedrückten Tasten** (`prev_left` … `prev_fire`, ca. 0,1 s vorher): Menschen halten Tasten gedrückt, '
                          'deshalb sagt die vorige Aktion die nächste am besten voraus (Merkmalsversion 2). '
                          'die genaue Zahl gibt die nächste Zelle aus. '
                          'Zwei Beispiele, getrennt nach Besitzer und Bots: Abstand zum nächsten Gegner und Abstand zur Wand voraus.'),
        new_code_cell('''\
print(f'Jeder Messwert hat {len(recs[0].header["featureNames"])} Merkmale.')
fig, axes = plt.subplots(1, 2, figsize=(11, 3.8))
plot_feature_hist(df, 'enemy0_dist', 'gruppe', axes[0])
plot_feature_hist(df, 'ray0_dist', 'gruppe', axes[1])
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('## Datenqualität\n\n`quality_report` zählt Zeilen, fehlende Werte, Duplikate und den Anteil der Leerlauf-Aktion ("nichts" gedrückt).'),
        new_code_cell('''\
report = quality_report(df)
owner_report = quality_report(owner_df)
for key in ('zeilen', 'nan_werte', 'duplikate', 'idle_anteil'):
    print(f'{key:12s} alle: {report[key]!s:>10}   Besitzer: {owner_report[key]!s:>10}')
print()
print('Samples pro Partie (Besitzer):')
print(pd.Series(owner_report['samples_pro_partie']).to_string())'''),
        new_markdown_cell('''\
## Fazit

* Die Datenmenge ist die wichtigste Grenze: Je weniger Partien des Besitzers vorliegen, desto unsicherer wird jede spätere Bewertung (Testpartien sind dann nur wenige).
* Die Aktionsverteilung ist **unausgeglichen**: Wenige Aktionen (z. B. Fahren mit Drehen) kommen oft vor, andere selten. Darum vergleichen wir später mit einer Basislinie und prüfen Klassengewichte.
* Es gibt Leerlauf-Phasen und Zeilen, in denen der Panzer tot oder gerade erst neu gestartet (geschützt) ist. Das sind keine Entscheidungen des Spielers. Sie werden in Notebook 03 bereinigt.
* Im Demo-Modus ersetzen Bot-Daten die eigenen Aufnahmen: Dann sagen die Bilder etwas über die Regel-Bots, nicht über den Besitzer.'''),
    ]
    save('02_data_understanding.ipynb', c)


# ---------------------------------------------------------------- 03 Datenaufbereitung

def nb03():
    c = standard_start('# Phase 3: Datenaufbereitung (Data Preparation)',
                       'Aus den Rohdaten wird ein sauberer Datensatz für das Training: Besitzer auswählen, bereinigen, '
                       'Merkmale wählen, nach Partien aufteilen, skalieren und Klassen gewichten.')
    c += [
        new_markdown_cell('## Besitzer auswählen\n\n'
                          '`select_owner` behält nur die Zeilen des Spielers `OWNER_NAME`. Gibt es keine, meldet die Funktion '
                          'die gefundenen Namen (häufiger Fehler: Name im Spiel anders geschrieben als in `config.py`).'),
        new_code_cell('''\
print('Zeilen insgesamt:', len(df), '  davon Besitzer:', len(owner_df))
print('Namen in den Daten:', sorted(df['name'].unique()))'''),
        new_markdown_cell('## Bereinigung (vorher / nachher)\n\n'
                          '`clean` entfernt (1) Zeilen, in denen der Panzer tot ist, (2) Zeilen mit Spawn-Schutz (der Spieler steuert dann nicht wirklich), '
                          '(3) fehlende Werte und (4) lange Leerlaufphasen: Phasen mit Aktion "nichts" über 2 s werden auf die ersten 0,5 s gekürzt, '
                          'damit das Modell nicht lernt, einfach stehenzubleiben.'),
        new_code_cell('''\
from tankml.prepare import clean

owner_clean = clean(owner_df)
vorher, nachher = len(owner_df), len(owner_clean)
print(f'Zeilen vorher : {vorher}')
print(f'Zeilen nachher: {nachher}  ({vorher - nachher} entfernt, {100 * (vorher - nachher) / max(vorher, 1):.1f} %)')
print(f'Leerlauf-Anteil vorher: {(owner_df["action"] == 0).mean():.1%}, nachher: {(owner_clean["action"] == 0).mean():.1%}')

fig, ax = plt.subplots(figsize=(5, 3.5))
ax.bar(['vorher', 'nachher'], [vorher, nachher], color=['#999999', '#1f77b4'])
ax.set_title('Anzahl Messwerte des Besitzers')
ax.set_ylabel('Zeilen')
plt.show()'''),
        new_markdown_cell('## Merkmalsauswahl\n\n'
                          'Merkmale ohne Streuung (immer derselbe Wert, z. B. ein Power-Up, das nie eingesammelt wurde) tragen nichts bei '
                          'und machen die Skalierung unsicher (Division durch 0). `select_features` entfernt sie.'),
        new_code_cell('''\
from tankml.prepare import feature_columns, select_features

alle = feature_columns(owner_clean)
gewaehlt = select_features(owner_clean)
entfernt = [f for f in alle if f not in gewaehlt]
print(f'{len(alle)} Merkmale, davon {len(gewaehlt)} mit Streuung. Entfernt: {entfernt if entfernt else "keines"}')'''),
        new_markdown_cell('## Aufteilung nach Partien\n\n'
                          '**Wichtig:** Wir teilen nach *Partie*, nicht zufällig nach Zeilen. Aufeinanderfolgende Messwerte (alle 100 ms) sind einander sehr ähnlich. '
                          'Würde man zufällig mischen, läge fast jede Testzeile neben einer fast gleichen Trainingszeile, und das Modell würde '
                          'sich scheinbar gut schlagen, obwohl es nur auswendig gelernt hat (**Datenleck**). Mit der Trennung nach Partien sind die Testpartien wirklich neu. '
                          'Dafür braucht man mindestens 3 Partien (Training, Validierung, Test).'),
        new_code_cell('''\
from tankml.prepare import split_by_match

train, val, test = split_by_match(owner_clean, test=0.2, val=0.1, seed=0)
for name, part in (('Training', train), ('Validierung', val), ('Test', test)):
    print(f'{name:12s}: {part["match"].nunique()} Partien, {len(part)} Zeilen')
assert not set(train['match']) & set(test['match']), 'Datenleck: Partie in Training und Test!'
print('Prüfung bestanden: keine Partie liegt in Training und Test.')'''),
        new_markdown_cell('## Skalierung und Klassengewichte\n\n'
                          'Neuronale Netze lernen besser, wenn alle Merkmale ähnlich groß sind. Wir ziehen den **Mittelwert** ab und teilen durch die **Standardabweichung**, '
                          'beides nur aus den *Trainingsdaten* berechnet (sonst Datenleck). Dieselben Zahlen werden später im Spiel verwendet.\n\n'
                          'Weil seltene Aktionen sonst untergehen, kann man **Klassengewichte** berechnen: seltene Klassen zählen mehr. '
                          'Ob das hilft, ist offen (es kann die Gesamt-Genauigkeit senken), darum vergleichen wir beide Varianten.'),
        new_code_cell('''\
from tankml.prepare import build_dataset, class_weights

ds = build_dataset(owner_df, seed=0)
print(f'Training {ds.X_train.shape}, Validierung {ds.X_val.shape}, Test {ds.X_test.shape}')
print('Mittelwert der skalierten Trainingsdaten (soll ca. 0 sein):', np.round(ds.X_train.mean(), 3))
print('Std der skalierten Trainingsdaten (soll ca. 1 sein):', np.round(ds.X_train.std(), 3))

cw = class_weights(ds.y_train)
gewichte = pd.Series({config.ACTION_LABELS[a]: round(w, 2) for a, w in cw.items()}, name='Gewicht')
display(gewichte.sort_values().to_frame())'''),
        new_markdown_cell('## Optional: Bot-Daten als Zusatz\n\n'
                          'Mit wenigen eigenen Partien kann man Zeilen der **Soldat-Bots** beimischen (`bots_df`, andere Menschen und Rookie-Bots nicht). '
                          'Sie gelten nur im **Training** und zählen weniger (`bot_weight=0.3`). '
                          'Validierung und Test bleiben rein vom Besitzer. Partien, in denen der Besitzer mitspielte, werden nicht doppelt benutzt.'),
        new_code_cell('''\
ds_mix = build_dataset(owner_df, bots_df if len(bots_df) else None, bot_weight=0.3, seed=0)
print(f'Nur Besitzer : {len(ds.y_train)} Trainingszeilen')
print(f'Mit Bot-Daten: {len(ds_mix.y_train)} Trainingszeilen, Gewichtssumme {ds_mix.w_train.sum():.0f}')
print(f'Test unverändert: {len(ds.y_test)} = {len(ds_mix.y_test)} Zeilen')'''),
        new_markdown_cell('## Datenanreicherung durch Spiegeln\n\n'
                          'Die Arena ist links/rechts und oben/unten symmetrisch. Spiegelt man eine ganze Partie, entsteht eine genauso gültige Partie – '
                          'nur dass aus „links drehen“ „rechts drehen“ wird (bei der 180°-Drehung bleibt die Drehrichtung gleich). '
                          'Aus jeder eigenen Partie werden so **drei zusätzliche**. Die Merkmale rechnet dabei das Spiel selbst neu aus (Headless-Runner), '
                          'damit Wandabstände und Gegnerwinkel genau stimmen.\n\n'
                          '**Kein Datenleck:** Gespiegelte Zeilen behalten die Partie-ID ihrer Quelle und kommen nur für Trainings-Partien dazu. '
                          'Validierung und Test bleiben echte, ungespiegelte Partien.'),
        new_code_cell('''\
from tankml.augment import mirrored_owner_rows
from tankml.sim import Simulator

with Simulator() as sim:
    aug_df = mirrored_owner_rows(recs, owner_df, sim)
ds_aug = build_dataset(owner_df, seed=0, df_aug=aug_df)
print(f'Gespiegelte Zeilen insgesamt: {len(aug_df)}')
print(f'Ohne Spiegeln: {len(ds.y_train)} Trainingszeilen')
print(f'Mit Spiegeln : {len(ds_aug.y_train)} Trainingszeilen (ca. das Vierfache)')
print(f'Test unverändert: {len(ds.y_test)} = {len(ds_aug.y_test)} Zeilen')'''),
        new_markdown_cell('''\
## Fazit

Der Datensatz ist bereinigt, nach Partien getrennt und skaliert. Mittelwert, Standardabweichung und die Merkmalsliste gehören zum Modell und werden mit ihm exportiert.
Weiter mit dem Training in Notebook 04.'''),
    ]
    save('03_data_preparation.ipynb', c)


# ---------------------------------------------------------------- 04 Modellierung

def nb04():
    c = standard_start('# Phase 4: Modellierung (Modeling)',
                       'Zuerst trainieren wir den **Mirror** (überwachtes Lernen aus den Aufnahmen), danach entsteht der **Elite** '
                       'durch Lernen aus den eigenen Partien (Selbstspiel). Beide Modelle werden in `MODELS_DIR` gespeichert.',
                       extra_params=(
                           "# True: eine vorhandene models/elite.json (z. B. aus einem langen Lauf mit train_elite.py) darf ersetzt werden\n"
                           "OVERWRITE_ELITE = False\n"))
    c += [
        new_markdown_cell('## Datensatz\n\nDerselbe Aufbau wie in Notebook 03, standardmäßig mit den gespiegelten Partien (`MIRROR = True`).'),
        new_code_cell('''\
from tankml.prepare import build_dataset

from tankml.augment import mirrored_owner_rows
from tankml.sim import Simulator

WITH_BOTS = False   # True: Soldat-Bot-Daten mit kleinem Gewicht beimischen
MIRROR = True       # True: gespiegelte Varianten der eigenen Partien dazunehmen (nur im Training, siehe Notebook 03)
aug_df = None
if MIRROR:
    with Simulator() as sim:
        aug_df = mirrored_owner_rows(recs, owner_df, sim)
ds = build_dataset(owner_df, bots_df if (WITH_BOTS and len(bots_df)) else None, bot_weight=0.3, seed=0, df_aug=aug_df)
print(f'Training {ds.X_train.shape}, Validierung {ds.X_val.shape}, Test {ds.X_test.shape}')'''),
        new_markdown_cell('## Basislinie\n\nBevor wir ein Netz bewerten, brauchen wir einen Maßstab: Wie gut wäre ein Modell, das **immer die häufigste Aktion** der Trainingsdaten sagt? '
                          'Ein Netz muss diese Zahl deutlich übertreffen, sonst hat es nichts Sinnvolles gelernt.'),
        new_code_cell('''\
from tankml.model import baseline_majority

base = baseline_majority(ds.y_train, ds.y_test)
print(f'Basislinie (immer die häufigste Aktion): {base:.1%} Genauigkeit auf den Testpartien')'''),
        new_markdown_cell('## Mirror trainieren (MLP)\n\n'
                          'Das Modell ist ein **MLP** (mehrschichtiges Perzeptron) mit zwei versteckten Schichten zu je 64 Neuronen und ReLU-Aktivierung; '
                          'die Ausgabeschicht hat eine Wahrscheinlichkeit pro Aktion (Softmax). Die Gewichte werden durch Gradientenabstieg so angepasst, dass '
                          'der Fehler (Kreuzentropie) sinkt. Der Parameter `max_iter` ist die Zahl der Durchläufe (Epochen) durch die Daten.\n\n'
                          '**Regularisierung (`alpha`):** Ein Strafterm für große Gewichte. Ohne ihn lernt das Netz die wenigen Trainingspartien auswendig '
                          'und rät auf neuen Partien schlechter als „immer vor“. In einer Kreuzvalidierung (jede eigene Partie einmal zurückgehalten) '
                          'stieg die Genauigkeit von 25 % (alpha = 0,0001) auf 35 % (alpha = 3); mit den zuletzt gedrückten Tasten als Merkmal '
                          '(`prev_*`) auf über 50 %.'),
        new_code_cell('''\
from tankml.model import evaluate_classifier, train_mlp

hidden = (16,) if QUICK else (64, 64)
max_iter = 20 if QUICK else 200
clf = train_mlp(ds, hidden=hidden, max_iter=max_iter, seed=0)   # alpha = 3 (Standard)
val = evaluate_classifier(clf, ds.X_val, ds.y_val)
test = evaluate_classifier(clf, ds.X_test, ds.y_test)
print(f'Genauigkeit Validierung: {val["accuracy"]:.1%}')
print(f'Genauigkeit Test       : {test["accuracy"]:.1%}   (Top-3: {test["top3"]:.1%}, Basislinie: {base:.1%})')'''),
        new_markdown_cell('### Lernkurve\n\nDer Trainingsfehler sollte mit jeder Epoche sinken. Flacht die Kurve ab, bringt längeres Training nichts mehr.'),
        new_code_cell('''\
fig, ax = plt.subplots(figsize=(7, 3.8))
ax.plot(range(1, len(clf.loss_curve_) + 1), clf.loss_curve_)
ax.set_title('Lernkurve des Mirror-Modells')
ax.set_xlabel('Epoche')
ax.set_ylabel('Trainingsfehler (Kreuzentropie)')
plt.show()'''),
        new_markdown_cell('### Mirror speichern\n\n'
                          '`export_mlp` schreibt Gewichte, Merkmalsnamen, Mittelwert und Standardabweichung in eine JSON-Datei, die das Spiel lesen kann. '
                          'Die Kennzahlen kommen in die Metadaten, damit die Fortschrittsseite sie anzeigen kann.'),
        new_code_cell('''\
from datetime import datetime, timezone
from tankml.export import export_mlp

MODELS_DIR.mkdir(parents=True, exist_ok=True)
meta = {'name': 'mirror', 'trainedAt': datetime.now(timezone.utc).isoformat(), 'owner': OWNER_NAME,
        'samples': int(len(ds.y_train)), 'valAccuracy': val['accuracy'], 'testAccuracy': test['accuracy'],
        'testTop3': test['top3'], 'baseline': base, 'withBots': WITH_BOTS, 'mirrored': MIRROR, 'demo': DEMO}
if (MODELS_DIR / 'mirror.json').is_file():
    print('Hinweis: Eine vorhandene mirror.json wird durch das neu trainierte Modell ersetzt.')
mirror = export_mlp(clf, ds.features, ds.mean, ds.std, MODELS_DIR / 'mirror.json', meta,
                    features_version=recs[0].header.get('featuresVersion', 1))
n_weights = sum(np.asarray(L['W']).size + len(L['b']) for L in mirror['layers'])
print(f'Gespeichert: {MODELS_DIR / "mirror.json"}  ({len(mirror["features"])} Merkmale, {n_weights} Gewichte)')'''),
        new_markdown_cell('''\
## Elite: Lernen aus den eigenen Partien

Der Mirror kann den Besitzer höchstens *nachahmen*. Der Elite soll *besser* werden. Er lernt in **Runden** aus seinen eigenen Partien
(*gewichtetes Nachahmungslernen aus Selbstspiel*):

1. **Selbstspiel:** Der aktuelle Elite spielt viele Duelle gegen Rookie, Soldat, Mirror und seine letzte Version (Aktionen gezogen wie im Spiel).
2. **Bewertung jedes Zuges:** Für einen Zug zur Zeit $t$ zählen die Ereignisse der nächsten 3 Sekunden:
   $G = \sum s \cdot 0{,}5^{(t_e - t)/1\,\mathrm{s}}$ mit $s = +1$ für einen eigenen Abschuss und $s = -1$ für den eigenen Tod.
3. **Gewicht:** $w = \min\big(e^{(G - \bar G)/0{,}5},\ 20\big)$ – Züge vor einem Abschuss zählen bis zu 20-mal mehr, Züge vor dem eigenen Tod weniger,
   gewöhnliche Züge etwa einfach.
4. **Training:** Ein neues Netz lernt die Züge des Besitzers (Gewicht 1, mit Spiegelungen) **und** die gewichteten Selbstspiel-Züge der letzten
   drei Runden (zusammen die Hälfte des Trainingsgewichts). So bleibt die Spielweise des Besitzers erhalten.
5. **Prüfung:** Das neue Modell spielt feste Testpartien (immer dieselben Seeds) gegen Soldat und Mirror. Es wird nur **übernommen**, wenn es
   mindestens so gut ist wie das bisherige und nicht auffällig anders schießt (0,5- bis 3-mal so oft wie der Besitzer) – kein „Dauerfeuer“-Trick.

### Versuch 1: Evolution der Gewichte

Zuerst haben wir den Elite durch **Evolution** verbessert: zufälliges Rauschen auf alle rund 9 000 Gewichte, die besten Kandidaten bleiben.
Gemessen auf den echten Daten (40 Duelle je Gegner):

| Variante | Siege gegen Soldat (von 40) | K/D gegen Soldat | Schüsse je Partie |
|---|---|---|---|
| Mirror (Start) | 1 | 0,15 | 13 |
| Evolution, Fitness Abschüsse − Tode | 0 | 0,01 | 0,9 (hat gelernt, sich zu verstecken) |
| Evolution, Fitness 3 · Abschüsse − Tode | 3–5 | 0,23 | 120 (hat gelernt, dauernd zu feuern) |

Die Zufallssuche findet bei so vielen Gewichten keine bessere Spielweise, sondern Tricks. Deshalb lernt der Elite jetzt aus einzelnen
Zügen – Tausende Signale je Runde statt einer Zahl je Kandidat. Ein Stück CRISP-DM: zurück von der Evaluation in die Modellierung.

Die Parameter unten sind **bewusst klein**, damit das Notebook in Minuten läuft. Den langen Lauf macht `ml/scripts/train_elite.py`
(Voreinstellung 10 Runden mit je 200 Partien, siehe README).

**Schutz vor Überschreiben:** Existiert schon eine `elite.json` und ist `OVERWRITE_ELITE = False` (Voreinstellung), speichert dieses Notebook
sein Ergebnis als `elite_notebook.json` (Verlauf: `elite_notebook_history.json`).'''),
        new_code_cell('''\
import json
from tankml.selfplay import improve, owner_shots_per_minute
from tankml.sim import SimulatorPool

if QUICK:
    ROUNDS, MATCHES, SECONDS, BENCH, WORKERS = 2, 4, 10, 4, 1
else:
    ROUNDS, MATCHES, SECONDS, BENCH, WORKERS = 4, 100, 60, 20, 4
if (MODELS_DIR / 'elite.json').is_file() and not OVERWRITE_ELITE:
    ELITE_NAME = 'elite_notebook'
    print('Hinweis: Es gibt schon eine elite.json. Damit sie nicht überschrieben wird, speichert dieses Notebook '
          'unter elite_notebook.json (zum Ersetzen OVERWRITE_ELITE = True setzen).')
else:
    ELITE_NAME = 'elite'
owner_spm = owner_shots_per_minute(recs, OWNER_NAME)
print(f'Besitzer: {owner_spm:.1f} Schüsse pro Minute')
print(f'Lernen aus Selbstspiel: {ROUNDS} Runden, {MATCHES} Partien je Runde, {BENCH} Testpartien je Gegner, {SECONDS} s je Partie')

history = []
def on_round(r, best, row):
    history.append(row)
    (MODELS_DIR / f'{ELITE_NAME}_round_{r}.json').write_text(json.dumps(best), encoding='utf-8')
    status = 'Start' if r == 0 else ('übernommen' if row['accepted'] else 'verworfen')
    print(f'Runde {r}: gegen Soldat {row["vsSoldier"]:.0%}, gegen Mirror {row["vsMirror"]:.0%}, '
          f'Schüsse/Partie {row["shotsPerMatch"]:.1f} – {status}', flush=True)

with SimulatorPool(WORKERS) as pool:
    elite, _ = improve(mirror, owner_df, aug_df, pool, owner_spm, rounds=ROUNDS, matches=MATCHES,
                       seconds=SECONDS, bench=BENCH, on_round=on_round,
                       hidden=(16,) if QUICK else (64, 64), max_iter=20 if QUICK else 200)
(MODELS_DIR / f'{ELITE_NAME}.json').write_text(json.dumps(elite), encoding='utf-8')
(MODELS_DIR / f'{ELITE_NAME}_history.json').write_text(json.dumps(history, indent=1), encoding='utf-8')
print('Elite gespeichert:', MODELS_DIR / f'{ELITE_NAME}.json')'''),
        new_markdown_cell('### Siegquote je Runde\n\nSteigt die Siegquote über die Runden? Gemessen wird immer auf denselben Testpartien, '
                          'deshalb sind die Runden direkt vergleichbar. Hohle Punkte = Runde verworfen (das bisherige Modell blieb). '
                          'Bei wenigen Testpartien schwankt die Quote trotzdem stark.'),
        new_code_cell('''\
hist = pd.DataFrame(history)
display(hist.round(3))
fig, ax = plt.subplots(figsize=(7, 3.8))
for col, label, style in (('vsSoldier', 'gegen Soldat', '-'), ('vsMirror', 'gegen Mirror', '--')):
    ax.plot(hist['round'], hist[col], style, label=label)
    ok = hist['accepted'].astype(bool)
    ax.scatter(hist['round'][ok], hist[col][ok], zorder=3)
    ax.scatter(hist['round'][~ok], hist[col][~ok], facecolors='none', edgecolors='gray', zorder=3)
ax.set_title('Siegquote je Runde (Elite lernt aus Selbstspiel)')
ax.set_xlabel('Runde')
ax.set_ylabel('Siegquote (Unentschieden = halb)')
ax.set_ylim(0, 1)
ax.legend()
plt.show()'''),
        new_markdown_cell('''\
## Fazit

Wir haben zwei Modelle gespeichert: **Mirror** (überwacht aus den Aufnahmen) und **Elite** (Lernen aus Selbstspiel). Ob sie gut genug sind, entscheidet erst die Evaluation in Notebook 05:
die Genauigkeit auf *ungesehenen* Testpartien und die Siegquote im Turnier.'''),
    ]
    save('04_modeling.ipynb', c)


# ---------------------------------------------------------------- 05 Evaluation

def nb05():
    c = standard_start('# Phase 5: Evaluation (Bewertung)',
                       'Wir prüfen die gespeicherten Modelle (aus Notebook 04) ehrlich: Genauigkeit auf Testpartien, '
                       'Turnier gegen die anderen Stufen und Abgleich mit den Erfolgskriterien aus Notebook 01.')
    c += [
        new_markdown_cell('## Modelle laden\n\nDas Notebook bewertet die **gespeicherten JSON-Dateien**, also genau das, was später im Spiel läuft. '
                          'Dafür gibt es in `tankml.export` einen Vorwärtsdurchlauf in numpy, der das Spiel nachbildet.'),
        new_code_cell('''\
from tankml.export import forward, load_exported

mirror_path = MODELS_DIR / 'mirror.json'
assert mirror_path.is_file(), f'{mirror_path} fehlt. Bitte zuerst Notebook 04 ausführen.'
mirror = load_exported(mirror_path)
print('Mirror-Metadaten:', {k: mirror['meta'][k] for k in ('trainedAt', 'samples', 'testAccuracy', 'baseline') if k in mirror['meta']})'''),
        new_markdown_cell('## Mirror auf den Testpartien\n\n'
                          'Die Testpartien wurden nie zum Training benutzt (Aufteilung nach Partien, gleicher Seed wie in Notebook 04). '
                          'Berichtet werden die Genauigkeit (richtige Aktion), die **Top-3-Genauigkeit** (richtige Aktion unter den 3 wahrscheinlichsten) und die Konfusionsmatrix.'),
        new_code_cell('''\
from tankml.model import baseline_majority, evaluate_classifier
from tankml.prepare import build_dataset


class ExportedModel:
    """Packt das exportierte JSON in die predict_proba-Schnittstelle, damit evaluate_classifier es nutzen kann."""
    classes_ = np.arange(config.ACTION_COUNT)

    def __init__(self, model):
        self.model = model

    def predict_proba(self, X_scaled):
        raw = X_scaled * np.array(self.model['std']) + np.array(self.model['mean'])   # zurück zu Rohwerten
        return np.array([forward(self.model, row) for row in raw])


with_bots = bool(mirror['meta'].get('withBots', False))   # so wie in Notebook 04 trainiert
mirrored = bool(mirror['meta'].get('mirrored', False))
aug_df = None
if mirrored:
    from tankml.augment import mirrored_owner_rows
    from tankml.sim import Simulator
    with Simulator() as sim:
        aug_df = mirrored_owner_rows(recs, owner_df, sim)
ds = build_dataset(owner_df, bots_df if (with_bots and len(bots_df)) else None, bot_weight=0.3, seed=0, df_aug=aug_df)
print('Mirror wurde', 'mit' if with_bots else 'ohne', 'Bot-Daten und', 'mit' if mirrored else 'ohne',
      'Spiegelung trainiert; der Datensatz wird entsprechend gebaut (Test = nur echte Partien).')
assert ds.features == mirror['features'], 'Merkmalsliste weicht vom gespeicherten Modell ab (andere Daten/WITH_BOTS/MIRROR?)'
res = evaluate_classifier(ExportedModel(mirror), ds.X_test, ds.y_test)
base = baseline_majority(ds.y_train, ds.y_test)
print(f'Genauigkeit  : {res["accuracy"]:.1%}')
print(f'Top-3        : {res["top3"]:.1%}')
print(f'Basislinie   : {base:.1%}   (immer die häufigste Aktion)')
print(f'Testzeilen   : {len(ds.y_test)}')'''),
        new_code_cell('''\
conf = res['confusion']
anteil = conf / np.maximum(conf.sum(axis=1, keepdims=True), 1)     # je Zeile (wahre Aktion) auf 1 normiert
fig, ax = plt.subplots(figsize=(8, 7))
im = ax.imshow(anteil, cmap='Blues', vmin=0, vmax=1)
ax.set_xticks(range(config.ACTION_COUNT))
ax.set_yticks(range(config.ACTION_COUNT))
ax.set_xticklabels(config.ACTION_LABELS, rotation=90, fontsize=7)
ax.set_yticklabels(config.ACTION_LABELS, fontsize=7)
ax.set_title('Konfusionsmatrix des Mirror (Testpartien)')
ax.set_xlabel('vorhergesagte Aktion')
ax.set_ylabel('tatsächliche Aktion')
fig.colorbar(im, ax=ax, label='Anteil der tatsächlichen Aktion')
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('Die Diagonale zeigt richtige Vorhersagen. Typisch sind Verwechslungen zwischen ähnlichen Aktionen (z. B. "vor+Feuer" statt "vor"): '
                          'Menschen drücken Feuer oft spontan, das ist aus den Merkmalen schwer vorherzusagen. Das ist kein Fehler im Code, sondern eine echte Grenze der Daten.'),
        new_markdown_cell('## Turnier der Stufen\n\n'
                          'Jeder tritt gegen jeden an (Duelle, beide Startplätze, mehrere Seeds). Sieger eines Duells ist, wer mehr Abschüsse hat; '
                          'bei Gleichstand gilt unentschieden (zählt nicht als Sieg). Zu jeder Siegquote gehört ein **Wilson-Konfidenzintervall**: '
                          'Es zeigt, wie unsicher die Quote bei wenigen Spielen ist. Ein Intervall, das 50 % einschließt, bedeutet: kein klarer Unterschied.\n\n'
                          'Gemessen wird genau der Bot, der im Spiel antritt: Mirror und Elite ziehen ihre Aktion zufällig aus ihren Wahrscheinlichkeiten '
                          '(Temperatur 1, über die Seeds reproduzierbar). Würden sie immer die wahrscheinlichste Aktion nehmen, schössen sie nie: '
                          'Feuern ist in keiner Lage die häufigste Aktion, kommt aber regelmäßig vor.'),
        new_code_cell('''\
import json
from tankml.evaluate import tournament, tournament_entrants
from tankml.sim import SimulatorPool

# Jeder Bot spielt wie im Spiel: Mirror und Elite ziehen ihre Aktion zufällig (Temperatur 1, über die Seeds reproduzierbar).
entrants, notes = tournament_entrants(MODELS_DIR, early_generation=True)
for note in notes:
    print(note)

SEEDS, SECONDS, WORKERS = (range(1, 3), 10, 2) if QUICK else (range(1, 11), 60, 4)
print(f'Teilnehmer: {list(entrants)}; {len(SEEDS)} Seeds x 2 Startplätze, {SECONDS} s je Partie')
with SimulatorPool(WORKERS) as pool:
    table = tournament(pool, entrants, SEEDS, seconds=SECONDS)
display(table.round(3))'''),
        new_code_cell('''\
fig, ax = plt.subplots(figsize=(9, 4.2))
names = list(entrants)
width = 0.8 / max(len(names) - 1, 1)
for k, opp in enumerate(names):
    sub = table[table['opponent'] == opp].set_index('entrant').reindex(names).dropna()
    err = np.vstack([sub['win_rate'] - sub['ci_lo'], sub['ci_hi'] - sub['win_rate']])
    ax.bar(np.arange(len(names))[[names.index(n) for n in sub.index]] + (k - len(names) / 2) * width * 0.9 + width / 2,
           sub['win_rate'], width * 0.9, yerr=err, capsize=3, label=f'gegen {opp}')
ax.axhline(0.6, color='gray', linestyle='--', label='Ziel 60 %')
ax.set_xticks(range(len(names)))
ax.set_xticklabels(names)
ax.set_ylim(0, 1)
ax.set_title('Siegquote im Turnier (mit 95-%-Konfidenzintervall)')
ax.set_xlabel('Teilnehmer')
ax.set_ylabel('Siegquote')
ax.legend(fontsize=7, ncol=2)
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('## Besitzer gegen die Stufen\n\n'
                          '`owner_vs_levels` berechnet das Verhältnis Abschüsse zu Toden (K/D) des Besitzers gegen Bots je Stufe aus den Aufnahmen. '
                          'K/D über 1 heißt: der Besitzer ist überlegen. Mit zunehmender Zahl Partien zeigt sich, ob die Stufen für den Besitzer schwer genug sind.'),
        new_code_cell('''\
from tankml.evaluate import owner_vs_levels

kd = owner_vs_levels(recs, OWNER_NAME)
if kd.empty:
    print('Noch keine Partien des Besitzers gegen Bots in den Aufnahmen.')
else:
    display(kd.round(2))
    fig, ax = plt.subplots(figsize=(7, 3.8))
    for level, grp in kd.groupby('level'):
        ax.plot(grp['date'], grp['kd'], marker='o', label=str(level))
    ax.axhline(1, color='gray', linestyle='--')
    ax.set_title('K/D des Besitzers gegen die Bot-Stufen')
    ax.set_xlabel('Datum der Partie')
    ax.set_ylabel('Abschüsse / Tode')
    ax.legend()
    plt.xticks(rotation=45)
    plt.show()'''),
        new_markdown_cell('## Abgleich mit den Erfolgskriterien\n\n`build_progress` fasst alles zusammen und prüft die Kriterien aus Notebook 01; `write_progress` schreibt `progress.json` für die Fortschrittsseite des Spiels.'),
        new_code_cell('''\
from tankml.evaluate import build_progress, write_progress

progress = build_progress(recs, OWNER_NAME, table, MODELS_DIR)
crit = progress['criteria']
acc = progress['mirror']['accuracy']
print(f'Mirror: Genauigkeit {acc:.1%} gegen Ziel {crit["mirrorTarget"]:.0%} -> {"erreicht" if crit["mirrorMet"] else "NICHT erreicht"}')
elite_row = next((w for w in progress['winRates'] if w['entrant'] == 'elite'), None)
if elite_row:
    print(f'Elite: gegen Soldat {elite_row["vsSoldier"]:.0%}, gegen Mirror {elite_row["vsMirror"]:.0%} '
          f'(Ziel je {crit["eliteTarget"]:.0%}) -> {"erreicht" if crit["eliteMet"] else "NICHT erreicht"}')
path = write_progress(progress, MODELS_DIR / 'progress.json')
print('progress.json geschrieben:', path)
if DEMO:
    print('Demo-Modus: Zahlen stammen von Bot-Daten und zählen nicht als Ergebnis.')'''),
        new_markdown_cell('''\
## Fazit und ehrliche Einordnung

* Die Kriterien sind **Ziele**. Wird ein Ziel verfehlt, steht das hier so drin; wir passen weder die Testdaten noch die Schwelle nachträglich an.
* **Mirror:** Wichtig ist der Abstand zur Basislinie, nicht allein die Prozentzahl. Wenige eigene Partien bedeuten wenige Testpartien und damit eine unsichere Schätzung.
* **Elite:** Mit nur wenigen Spielen je Paar sind die Konfidenzintervalle breit. Überlappen sie sich, darf man nicht behaupten, einer sei besser. Mehr Runden (`train_elite.py`) und mehr Turnierspiele (`evaluate.py`) verbessern beides.
* Grenzen: Die Fitness wird nur gegen drei Gegner gemessen (Überanpassung an sie ist möglich), und menschliches Verhalten enthält Zufall, den kein Modell vorhersagen kann.'''),
    ]
    save('05_evaluation.ipynb', c)


# ---------------------------------------------------------------- 06 Bereitstellung

def nb06():
    c = standard_start('# Phase 6: Bereitstellung (Deployment)',
                       'Die Modelle sind trainiert und bewertet. Jetzt prüfen wir, dass das Spiel sie tatsächlich laden und ausführen kann, '
                       'und beschreiben, wie man gegen die Stufen spielt.')
    c += [
        new_markdown_cell('## Export\n\nIn Notebook 04 hat `export_mlp` die Modelle als JSON geschrieben (`mirror.json`, `elite.json`). Das Format `tank-mlp` enthält die Merkmalsnamen, '
                          'Mittelwert und Standardabweichung (für die Skalierung), alle Schichten mit Gewichten (`W`), Biases (`b`) und Aktivierung sowie Metadaten. '
                          'Das Spiel braucht daher keinen Python-Code und keine Bibliothek, nur eine Matrixmultiplikation je Schicht.'),
        new_code_cell('''\
from tankml.export import load_exported

for name in ('mirror', 'elite'):
    path = MODELS_DIR / f'{name}.json'
    if not path.is_file():
        print(f'{name}: {path} fehlt (Notebook 04 ausführen)')
        continue
    m = load_exported(path)
    shape = ' -> '.join([str(len(m['features']))] + [str(len(L['b'])) for L in m['layers']])
    print(f'{name:7s} {path.stat().st_size / 1024:6.0f} KB, Schichten {shape}, Merkmalsversion {m["featuresVersion"]}')'''),
        new_markdown_cell('## Prüfung 1: Passen Modell und Spiel zusammen?\n\n'
                          'Das Modell ist nur gültig, wenn es dieselben Merkmale erwartet, die das Spiel liefert. Die Aufnahmen enthalten die Merkmalsliste des Spiels (Kopfzeile).'),
        new_code_cell('''\
mirror = load_exported(MODELS_DIR / 'mirror.json')
game_features = list(recs[0].header['featureNames'])
missing = [f for f in mirror['features'] if f not in game_features]
assert not missing, f'Modell erwartet Merkmale, die das Spiel nicht liefert: {missing}'
assert mirror['featuresVersion'] == recs[0].header.get('featuresVersion', 1), 'Merkmalsversion passt nicht'
print(f'In Ordnung: alle {len(mirror["features"])} Merkmale des Modells werden vom Spiel geliefert (Version {mirror["featuresVersion"]}).')'''),
        new_markdown_cell('## Prüfung 2: Headless-Lauf\n\n'
                          'Wir lassen die exportierten Modelle im Spiel-Simulator (Node) gegeneinander antreten. Läuft das ohne Fehler und treffen die Bots überhaupt, '
                          'funktioniert der JavaScript-Vorwärtsdurchlauf mit unseren Gewichten.'),
        new_code_cell('''\
from tankml.sim import Simulator

bots = [{'policy': 'mlp', 'model': mirror}]
elite_path = MODELS_DIR / 'elite.json'
bots.append({'policy': 'mlp', 'model': load_exported(elite_path)} if elite_path.is_file()
            else {'policy': 'rules', 'level': 'soldier'})
with Simulator() as sim:
    res = sim.match(bots, seed=1, seconds=10 if QUICK else 60)
for name, b in zip(['mirror', 'elite' if elite_path.is_file() else 'soldier'], res['result']['bots']):
    print(f'{name:8s} Abschüsse {b["kills"]}, Tode {b["deaths"]}, Schüsse {b["shots"]}, Treffer {b["hits"]}')'''),
        new_markdown_cell('## Prüfung 3: Wie lädt der Server die Modelle?\n\n'
                          'Beim Start liest `server/bots/levels.js` die Dateien `models/mirror.json` und `models/elite.json`. '
                          'Fehlt eine Datei oder ist sie defekt, wird die Stufe einfach nicht angeboten (im Menü "Noch nicht trainiert"), und der Server stürzt nicht ab. '
                          'Die Stufen Rookie, Soldat und Adaptiv sind immer da. Wir fragen den Server-Code direkt, was er in unserem Ordner findet.'),
        new_code_cell('''\
import json
import subprocess

js = ("const {loadModels, availableLevels} = require(process.argv[1] + '/server/bots/levels.js');"
      "const m = loadModels(process.argv[2]); console.log(JSON.stringify(availableLevels(m)));")
out = subprocess.run(['node', '-e', js, str(config.REPO_ROOT), str(MODELS_DIR)], capture_output=True, text=True, check=True)
levels = json.loads(out.stdout)
print('Der Server würde diese Stufen anbieten:', levels)
assert 'mirror' in levels, 'mirror.json wurde vom Server nicht akzeptiert'
if not (MODELS_DIR / 'elite.json').is_file():
    print('(elite.json fehlt, deshalb keine Stufe "elite")')'''),
        new_markdown_cell('''\
## Einsatz im Spiel

1. Die Dateien liegen im Ordner `models/` im Projekt (bei eigenen Daten schreibt Notebook 04 direkt dorthin; im Demo-Modus nicht, damit nichts überschrieben wird).
2. Server starten: `npm start`, dann im Browser die Lobby öffnen.
3. In der Lobby einen Bot hinzufügen und die Stufe wählen: **Rookie**, **Soldat**, **Mirror** (dein Stil), **Elite** (per Selbstspiel verbessert) oder **Adaptiv** (passt sich dir an).
4. Nach jedem Spieltag liegen neue Aufnahmen in `data/recordings/`. Mit `python ml/scripts/train_mirror.py` und `python ml/scripts/train_elite.py` (oder diesen Notebooks) trainiert man neu, `python ml/scripts/evaluate.py` aktualisiert `models/progress.json`; die Seite `/progress.html` zeigt den Fortschritt.

## Ausblick und Grenzen

* **Mehr Daten:** Je mehr Partien, desto verlässlicher Mirror und Test. Besonders unterschiedliche Spielsituationen (Karten, Modi) helfen.
* **Längeres Training:** Das Notebook rechnet nur wenige Runden. `train_elite.py` erlaubt lange Läufe (mehr Runden, mehr Partien je Runde).
* **Bessere Merkmale/Modelle:** z. B. Verlauf der letzten Schritte als Merkmal, größeres Netz, echtes Verstärkungslernen (z. B. PPO) statt gewichteter Nachahmung. Das MLP sieht nur den aktuellen Moment und die zuletzt gedrückten Tasten, nicht die längere Vorgeschichte.
* **Überwachung:** Das Spiel misst weiter, wie der Besitzer gegen die Stufen abschneidet (K/D in Notebook 05). Wird er deutlich besser, ist es Zeit für neues Training: der CRISP-DM-Kreislauf beginnt von vorn.'''),
    ]
    save('06_deployment.ipynb', c)


if __name__ == '__main__':
    for fn in (nb01, nb02, nb03, nb04, nb05, nb06):
        fn()
    print('Notebooks erzeugt in', OUT)
