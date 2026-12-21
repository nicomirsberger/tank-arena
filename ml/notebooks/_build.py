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


# Rechenintensive Auswertungen (Hyperparameter-Suche, Ablation, Lernkurve, ELO-Turnier, Generalisierung) lesen
# vorhandene Ergebnisdateien aus MODELS_DIR, statt alles neu zu rechnen.
RECOMPUTE_PARAM = '''\
# False: vorhandene Ergebnisdateien in MODELS_DIR (z. B. mirror_tuning.csv, ablation.csv, elo.csv) lesen;
# True: neu berechnen (kann ohne QUICK lange dauern)
RECOMPUTE = os.environ.get('TANKML_RECOMPUTE') == '1'


def cached_csv(name, source='diesem Notebook'):
    """Gespeichertes Ergebnis aus MODELS_DIR oder None (bei RECOMPUTE immer None). `source` = wer die Datei erzeugt."""
    path = MODELS_DIR / name
    if path.is_file() and not RECOMPUTE:
        print(f'Gelesen aus {path}, erzeugt von {source} (zum Neuberechnen RECOMPUTE = True setzen).')
        return pd.read_csv(path)
    return None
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
    for i, cell in enumerate(cells):   # feste Zell-IDs: erneutes Erzeugen ändert nur, was sich wirklich geändert hat
        cell['id'] = f'{name.split("_")[0]}-{i:03d}'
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
kein Grund, die Auswertung zu ändern. Beim Mirror berichten wir **zusätzlich den Macro-F1** (jede Aktion zählt gleich), weil die Genauigkeit bei
ungleich verteilten Aktionen täuschen kann, und beim Elite eine **ELO-Zahl** gegen einen festen Pool aller Stufen. Zum Vergleich: Es gibt 18 Aktionen, reines Raten liefe auf etwa 5 % hinaus, und "immer die häufigste Aktion"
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
| 04 | Modellierung | Mirror (Training, Kennzahlen wie Macro-F1, Kreuzvalidierung, Hyperparameter-Suche, Ablation, Lernkurve) und Elite (Lernen aus Selbstspiel) |
| 05 | Evaluation | Kennzahlen, Turnier, ELO, Generalisierung, Abgleich mit den Kriterien, `progress.json` |
| 06 | Bereitstellung | Export (inkl. Hyperparameter), Prüfung, Inferenzzeit, Einsatz im Spiel |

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
                           "# True: alle Partien von Menschen (wie ml/scripts/train_mirror.py); False: nur OWNER_NAME\n"
                           "ALL_HUMANS = True\n"
                           "# True: vorhandene models/mirror.json und mirror_metrics.json (z. B. aus train_mirror.py) dürfen ersetzt werden\n"
                           "OVERWRITE_MIRROR = False\n"
                           "# True: eine vorhandene models/elite.json (z. B. aus einem langen Lauf mit train_elite.py) darf ersetzt werden\n"
                           "OVERWRITE_ELITE = False\n" + RECOMPUTE_PARAM))
    c += [
        new_markdown_cell('## Datensatz\n\nDerselbe Aufbau wie in Notebook 03, standardmäßig mit den gespiegelten Partien (`MIRROR = True`). '
                          'Mit `ALL_HUMANS = True` (Voreinstellung) lernt der Mirror wie `ml/scripts/train_mirror.py` aus **allen Partien von Menschen**, '
                          'mit `False` nur aus denen von `OWNER_NAME`.'),
        new_code_cell('''\
from tankml.prepare import build_dataset, select_owner

if ALL_HUMANS:
    owner_df = select_owner(df, None)   # alle Menschen; Bot-Zeilen bleiben außen vor
print('Trainingsdaten von:', ', '.join(f'{n} ({k} Partien)' for n, k in sorted(owner_df.groupby('name')['match'].nunique().items())))

from tankml.augment import mirrored_owner_rows
from tankml.sim import Simulator

WITH_BOTS = False   # True: Soldat-Bot-Daten mit kleinem Gewicht beimischen
MIRROR = True       # True: gespiegelte Varianten der eigenen Partien dazunehmen (nur im Training, siehe Notebook 03)
aug_df = None
if MIRROR:
    with Simulator() as sim:
        aug_df = mirrored_owner_rows(recs, owner_df, sim)
ds = build_dataset(owner_df, bots_df if (WITH_BOTS and len(bots_df)) else None, bot_weight=0.3, seed=config.SEED, df_aug=aug_df)
print(f'Training {ds.X_train.shape}, Validierung {ds.X_val.shape}, Test {ds.X_test.shape}')'''),
        new_markdown_cell('## Basislinie\n\nBevor wir ein Netz bewerten, brauchen wir einen Maßstab: Wie gut wäre ein Modell, das **immer die häufigste Aktion** der Trainingsdaten sagt? '
                          'Ein Netz muss diese Zahl deutlich übertreffen, sonst hat es nichts Sinnvolles gelernt.'),
        new_code_cell('''\
from tankml.model import baseline_majority

base = baseline_majority(ds.y_train, ds.y_test)
print(f'Basislinie (immer die häufigste Aktion): {base:.1%} Genauigkeit auf den Testpartien')'''),
        new_markdown_cell('## Mirror trainieren (MLP)\n\n'
                          'Das Modell ist ein **MLP** (mehrschichtiges Perzeptron) mit ReLU-Aktivierung in den versteckten Schichten; '
                          'die Ausgabeschicht hat eine Wahrscheinlichkeit pro Aktion (Softmax). Die Gewichte werden durch Gradientenabstieg (Adam) so angepasst, dass '
                          'der Fehler (Kreuzentropie) sinkt. `max_iter` ist die Zahl der Durchläufe (Epochen) durch die Daten.\n\n'
                          '**Hyperparameter:** Die Voreinstellungen stehen zentral in `tankml/config.py` (`MLP_PARAMS`, `SEED`). Gibt es schon '
                          '`models/mirror_metrics.json` (von `train_mirror.py`, nach `--tune` mit den besten Werten der Hyperparameter-Suche), übernimmt das '
                          'Notebook die dort gespeicherten Parameter, damit es dasselbe Modell nachbaut. Im Schnellmodus (`QUICK`) werden Netzgröße und Epochen '
                          'verkleinert. Beim Export landen die verwendeten Werte als `meta.hyperparams` im Modell – man sieht also immer, womit es entstand.\n\n'
                          '**Regularisierung (`alpha`):** Ein Strafterm für große Gewichte. Ohne ihn lernt das Netz die wenigen Trainingspartien auswendig '
                          'und rät auf neuen Partien schlechter als „immer vor“. Welcher Wert am besten ist, klärt weiter unten die **Hyperparameter-Suche**.'),
        new_code_cell('''\
from tankml.model import evaluate_classifier, train_mlp

import json

PARAMS_MLP, PARAMS_SOURCE, PARAMS_FROM_SEARCH = dict(config.MLP_PARAMS), 'tankml/config.py', False
saved_metrics_path = MODELS_DIR / 'mirror_metrics.json'
if saved_metrics_path.is_file():
    try:
        saved_metrics = json.loads(saved_metrics_path.read_text(encoding='utf-8'))
        saved_params = saved_metrics.get('params') or {}
        PARAMS_MLP.update({k: v for k, v in saved_params.items() if k in config.MLP_PARAMS})
        PARAMS_MLP['hidden'] = tuple(PARAMS_MLP['hidden'])
        PARAMS_SOURCE = str(saved_metrics_path)
        PARAMS_FROM_SEARCH = bool(saved_metrics.get('cv_used_for_selection'))
    except (OSError, ValueError) as err:
        print(f'Hinweis: {saved_metrics_path} nicht lesbar ({err}), nehme tankml/config.py.')
if QUICK:
    PARAMS_MLP.update(hidden=(16,), max_iter=20)
print(f'Hyperparameter (aus {PARAMS_SOURCE}{", Ergebnis einer Hyperparameter-Suche" if PARAMS_FROM_SEARCH else ""}'
      f'{", QUICK verkleinert" if QUICK else ""}):', PARAMS_MLP, ' Seed:', config.SEED)
clf = train_mlp(ds, params=PARAMS_MLP, seed=config.SEED)
val = evaluate_classifier(clf, ds.X_val, ds.y_val)
test = evaluate_classifier(clf, ds.X_test, ds.y_test)
print(f'Genauigkeit Validierung: {val["accuracy"]:.1%}')
print(f'Genauigkeit Test       : {test["accuracy"]:.1%}   (Top-3: {test["top3"]:.1%}, Basislinie: {base:.1%})')'''),
        new_markdown_cell('### Verlustkurve\n\nDer Trainingsfehler sollte mit jeder Epoche sinken. Flacht die Kurve ab, bringt längeres Training nichts mehr. '
                          '(Nicht zu verwechseln mit der **Lernkurve** weiter unten: Die zeigt die Qualität in Abhängigkeit von der *Datenmenge*.)'),
        new_code_cell('''\
fig, ax = plt.subplots(figsize=(7, 3.8))
ax.plot(range(1, len(clf.loss_curve_) + 1), clf.loss_curve_)
ax.set_title('Verlustkurve des Mirror-Modells')
ax.set_xlabel('Epoche')
ax.set_ylabel('Trainingsfehler (Kreuzentropie)')
plt.show()'''),
        new_markdown_cell('''\
## Kennzahlen: mehr als Genauigkeit

Die Genauigkeit allein täuscht: Die Aktionen sind sehr ungleich verteilt („vor“ ist häufig, Feuern selten). Ein Modell, das nie schießt,
kann trotzdem eine ordentliche Genauigkeit haben. Darum berichten wir für jede Aktion $c$:

* **Precision** $P_c = \\frac{TP_c}{TP_c + FP_c}$ – wenn das Modell $c$ sagt, wie oft stimmt es?
* **Recall** $R_c = \\frac{TP_c}{TP_c + FN_c}$ – wie viele echte $c$ findet es?
* **F1** $F1_c = \\frac{2 P_c R_c}{P_c + R_c}$ – harmonisches Mittel, nur hoch, wenn beides hoch ist.

Zusammengefasst über alle Aktionen:

| Kennzahl | Bedeutung |
|---|---|
| **Macro-F1** | Mittel der F1-Werte, jede (vorkommende oder vorhergesagte) Aktion zählt gleich (Hauptkennzahl; seltene Aktionen wie Feuern zählen voll) |
| Weighted-F1 | Mittel der F1-Werte, gewichtet mit der Häufigkeit der Aktion |
| Balanced Accuracy | Mittel des Recalls je Aktion |
| Log-Loss | Wie gut sind die *Wahrscheinlichkeiten*? Kleiner ist besser; bestraft sichere Fehler stark |
| Top-3 | Richtige Aktion unter den drei wahrscheinlichsten |
| F1 Drehen / Fahren / Feuern | Eine Aktion besteht aus drei Teilentscheidungen (Aktion = Drehen·6 + Fahren·2 + Feuer). Drehen und Fahren als Macro-F1 über ihre 3 Werte, Feuern als F1 der Klasse „Feuer“ |

Macro-F1 mittelt über die Aktionen, die im Test vorkommen oder vorhergesagt werden (scikit-learn-Standard); Tabelle je Aktion
und Konfusionsmatrix nutzen alle 18 Aktionen (`labels=range(18)`, `zero_division=0`; `tankml/metrics.py`).
Zum Vergleich steht daneben die **Basislinie** „immer die häufigste Aktion“.'''),
        new_code_cell('''\
from tankml.metrics import classification_metrics, flat_scalars, full_proba, to_json

m_test = classification_metrics(ds.y_test, clf.predict_proba(ds.X_test), clf.classes_)
majority = int(pd.Series(ds.y_train).mode()[0])
m_base = classification_metrics(ds.y_test, np.eye(config.ACTION_COUNT)[[majority] * len(ds.y_test)], range(config.ACTION_COUNT))
print(f'Testpartien: {len(ds.y_test)} Zeilen. Macro-F1 {m_test["macro_f1"]:.3f} (Basislinie {m_base["macro_f1"]:.3f}), '
      f'F1 Feuern {flat_scalars(m_test)["fire_f1"]:.3f}')'''),
        new_markdown_cell('''\
## Kreuzvalidierung nach Partie

Eine einzige Aufteilung ist Glückssache: Eine Partie kann über ein Drittel aller Zeilen haben, und ob sie zufällig im Test landet,
verschiebt jede Kennzahl stark. Deshalb **k-fache Kreuzvalidierung nach Partie** (`tankml/cv.py`, `GroupKFold`): Jede Partie ist genau
einmal Testpartie, nie liegt eine Partie gleichzeitig in Training und Test. Gespiegelte Zeilen kommen nur zu den Trainingspartien des
Folds, der Skalierer wird je Fold neu aus den Trainingsdaten berechnet. Sehr kleine Partien (< `MIN_ROWS` Zeilen) sind nie Testpartie.

**Wichtig:** Die endgültigen Testpartien von oben bleiben auch hier draußen – sonst hätte die spätere Modellauswahl (Hyperparameter-Suche,
Ablation) die Testdaten schon „gesehen“, und die Testkennzahlen wären geschönt. Berichtet wird **Mittelwert ± Standardabweichung** über die Folds.'''),
        new_code_cell('''\
from tankml.cv import cross_validate, summarize
from tankml.prepare import clean, split_by_match

test_matches = sorted(split_by_match(clean(owner_df), seed=config.SEED)[2]['match'].unique())
dev = owner_df[~owner_df['match'].isin(test_matches)]
dev_aug = aug_df[~aug_df['match'].isin(test_matches)] if aug_df is not None else None
dev_bots = bots_df[~bots_df['match'].isin(test_matches)] if (WITH_BOTS and len(bots_df)) else None
K, MIN_ROWS = (2, 20) if QUICK else (5, 50)
CV_KW = dict(df_bots=dev_bots, bot_weight=0.3, k=K, min_rows=MIN_ROWS, seed=config.SEED)
print(f'Entwicklungsdaten: {dev["match"].nunique()} Partien (ohne die {len(test_matches)} Testpartien), {K} Folds')
try:
    cv_df = cross_validate(dev, dev_aug, params=PARAMS_MLP, **CV_KW)
    cv = summarize(cv_df)
    display(cv_df[['fold', 'n_test', 'n_train', 'accuracy', 'macro_f1', 'fire_f1', 'log_loss']].round(3))
except ValueError as err:
    cv_df, cv = None, None
    print('Kreuzvalidierung nicht möglich:', err)'''),
        new_markdown_cell('### Kennzahlen-Tabelle\n\nTest = die zurückgehaltenen Testpartien (ein Wert), CV = Mittel ± Standardabweichung über die Folds. '
                          'Die Standardabweichung zeigt, wie stark das Ergebnis von der Auswahl der Partien abhängt. Stammen die Hyperparameter '
                          'aus einer Suche (`train_mirror.py --tune`), heißt die Spalte „CV (zur Auswahl genutzt)“: Dieser Wert ist dann leicht optimistisch, '
                          'unabhängig ist nur der Testwert.'),
        new_code_cell('''\
TABLE = [('Genauigkeit', 'accuracy'), ('Balanced Accuracy', 'balanced_accuracy'), ('Macro-F1', 'macro_f1'),
         ('Weighted-F1', 'weighted_f1'), ('F1 Drehen', 'turn_f1'), ('F1 Fahren', 'move_f1'), ('F1 Feuern', 'fire_f1'),
         ('Log-Loss', 'log_loss'), ('Top-3', 'top3')]
flat, flat_base = flat_scalars(m_test), flat_scalars(m_base)
# Stammen die Parameter aus einer Suche per CV auf denselben Partien, ist der CV-Wert leicht optimistisch
CV_COL = 'CV (zur Auswahl genutzt)' if PARAMS_FROM_SEARCH else 'CV Mittel ± Std'
metrics_table = pd.DataFrame([{
    'Kennzahl': label, 'Test': flat[key],
    CV_COL: f'{cv[key][0]:.3f} ± {cv[key][1]:.3f}' if cv else '–',
    'Basislinie (Test)': flat_base[key] if key != 'log_loss' else np.nan,
} for label, key in TABLE]).set_index('Kennzahl')
display(metrics_table.round(3))'''),
        new_markdown_cell('### Precision, Recall und F1 je Aktion\n\nWelche Aktionen erkennt das Modell, welche nicht? '
                          'Aktionen mit wenig Testzeilen (Support) haben unsichere Werte.'),
        new_code_cell('''\
per_class = m_test['per_class']
display(per_class.set_index('label')[['precision', 'recall', 'f1', 'support']].round(3))
fig, ax = plt.subplots(figsize=(12, 4))
x = np.arange(config.ACTION_COUNT)
for k, (col, color) in enumerate((('precision', '#1f77b4'), ('recall', '#ff7f0e'), ('f1', '#2ca02c'))):
    ax.bar(x + (k - 1) * 0.27, per_class[col], 0.27, label=col.capitalize() if col != 'f1' else 'F1', color=color)
ax.set_xticks(x)
ax.set_xticklabels(config.ACTION_LABELS, rotation=60, ha='right', fontsize=8)
ax.set_ylim(0, 1)
ax.set_ylabel('Wert')
ax.set_title('Precision, Recall und F1 je Aktion (Testpartien)')
ax.legend()
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('### F1 je Teilaufgabe: Drehen, Fahren, Feuern\n\n'
                          'Oft ist nur eine Teilentscheidung falsch (z. B. richtig gefahren, aber nicht geschossen). '
                          'Die Zerlegung zeigt, *woran* es liegt.'),
        new_code_cell('''\
SUB_LABELS = {'turn': ('Drehen', ['keine', 'links', 'rechts']), 'move': ('Fahren', ['keine', 'vor', 'zurück']),
              'fire': ('Feuern', ['nein', 'ja'])}
fig, axes = plt.subplots(1, 3, figsize=(11, 3.4), sharey=True)
for ax, (key, (title, labels)) in zip(axes, SUB_LABELS.items()):
    f1s = m_test['sub'][key]['f1']
    ax.bar(labels, f1s, color='#2ca02c')
    ax.set_title(f'{title} (Genauigkeit {m_test["sub"][key]["accuracy"]:.0%})')
    ax.set_ylim(0, 1)
axes[0].set_ylabel('F1')
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('### Konfusionsmatrix (normiert)\n\nJede Zeile (tatsächliche Aktion) ist auf 1 normiert: Die Diagonale ist der Recall je Aktion, '
                          'die übrigen Felder zeigen, womit verwechselt wird.'),
        new_code_cell('''\
conf = m_test['confusion']
anteil = conf / np.maximum(conf.sum(axis=1, keepdims=True), 1)
fig, ax = plt.subplots(figsize=(8, 7))
im = ax.imshow(anteil, cmap='Blues', vmin=0, vmax=1)
ax.set_xticks(range(config.ACTION_COUNT))
ax.set_yticks(range(config.ACTION_COUNT))
ax.set_xticklabels(config.ACTION_LABELS, rotation=90, fontsize=7)
ax.set_yticklabels(config.ACTION_LABELS, fontsize=7)
ax.set_title('Konfusionsmatrix des Mirror (Testpartien, je Zeile normiert)')
ax.set_xlabel('vorhergesagte Aktion')
ax.set_ylabel('tatsächliche Aktion')
fig.colorbar(im, ax=ax, label='Anteil der tatsächlichen Aktion')
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('### Mirror speichern\n\n'
                          '`export_mlp` schreibt Gewichte, Merkmalsnamen, Mittelwert und Standardabweichung in eine JSON-Datei, die das Spiel lesen kann. '
                          'Die Kennzahlen kommen in die Metadaten, die Hyperparameter als `meta.hyperparams`. Zusätzlich entsteht eine Kennzahlen-Datei '
                          '(dasselbe Format wie `mirror_metrics.json` von `ml/scripts/train_mirror.py`); die Fortschrittsseite liest daraus Macro-F1 und F1 Feuern.\n\n'
                          '**Schutz vor Überschreiben:** Gibt es schon `mirror.json` oder `mirror_metrics.json` (z. B. vom Skript) und ist '
                          '`OVERWRITE_MIRROR = False` (Voreinstellung), speichert das Notebook als `mirror_notebook.json` und `mirror_notebook_metrics.json`.'),
        new_code_cell('''\
from datetime import datetime, timezone
from tankml.export import export_mlp

MODELS_DIR.mkdir(parents=True, exist_ok=True)
exists = (MODELS_DIR / 'mirror.json').is_file() or (MODELS_DIR / 'mirror_metrics.json').is_file()
MIRROR_NAME = 'mirror_notebook' if exists and not OVERWRITE_MIRROR else 'mirror'
if MIRROR_NAME != 'mirror':
    print('Hinweis: Es gibt schon mirror.json/mirror_metrics.json. Damit sie nicht überschrieben werden, speichert dieses Notebook '
          'unter mirror_notebook.json und mirror_notebook_metrics.json (zum Ersetzen OVERWRITE_MIRROR = True setzen).')
elif exists:
    print('Hinweis: Die vorhandene mirror.json wird durch das neu trainierte Modell ersetzt (OVERWRITE_MIRROR = True).')
meta = {'name': 'mirror', 'trainedAt': datetime.now(timezone.utc).isoformat(),
        'owner': 'alle Menschen' if ALL_HUMANS else OWNER_NAME, 'allHumans': ALL_HUMANS,
        'players': sorted(owner_df['name'].unique()),
        'samples': int(len(ds.y_train)), 'valAccuracy': val['accuracy'], 'testAccuracy': test['accuracy'],
        'testTop3': test['top3'], 'testMacroF1': flat['macro_f1'], 'testFireF1': flat['fire_f1'],
        'baseline': base, 'withBots': WITH_BOTS, 'mirrored': MIRROR, 'demo': DEMO}
if cv:
    meta.update(cvMacroF1=cv['macro_f1'][0], cvMacroF1Std=cv['macro_f1'][1], cvAccuracy=cv['accuracy'][0])
mirror = export_mlp(clf, ds.features, ds.mean, ds.std, MODELS_DIR / f'{MIRROR_NAME}.json', meta,
                    features_version=recs[0].header.get('featuresVersion', 1))
hp = clf.hyperparams_
mirror_metrics = {'test': to_json(m_test), 'cv': {k: list(v) for k, v in cv.items()} if cv else None, 'baseline': base,
                  'cv_used_for_selection': PARAMS_FROM_SEARCH, 'test_matches': test_matches,
                  'params': {**hp, 'hidden': list(hp['hidden'])}, 'k': K if cv else None}
(MODELS_DIR / f'{MIRROR_NAME}_metrics.json').write_text(json.dumps(mirror_metrics, indent=1, ensure_ascii=False), encoding='utf-8')
n_weights = sum(np.asarray(L['W']).size + len(L['b']) for L in mirror['layers'])
print(f'Gespeichert: {MODELS_DIR / (MIRROR_NAME + ".json")}  ({len(mirror["features"])} Merkmale, {n_weights} Gewichte)')
print('meta.hyperparams:', mirror['meta']['hyperparams'])'''),
        new_markdown_cell('''\
## Hyperparameter-Suche

Welche Netzgröße, welche Regularisierung und wie viel Klassengewichtung sind am besten? Jede Kombination wird per
**Kreuzvalidierung nach Partie** bewertet (ohne die Testpartien), sortiert nach **CV-Macro-F1**. Die volle Suche macht
`python ml/scripts/train_mirror.py --tune --cv` (36 Kombinationen, Ergebnis `models/mirror_tuning.csv`); liegt diese Datei vor, liest das
Notebook sie, sonst rechnet es ein kleines Gitter.

Ehrlich bleiben: Der CV-Wert der *besten* Kombination ist leicht optimistisch, weil mit ihm ausgewählt wurde.
Unabhängig sind dann nur die Kennzahlen auf den Testpartien.'''),
        new_code_cell('''\
from tankml.cv import grid_search

tuning = cached_csv('mirror_tuning.csv', 'ml/scripts/train_mirror.py --tune')
if tuning is None:
    GRID = ({'alpha': [1.0, 3.0], 'hidden': [(8,), (16,)]} if QUICK
            else {'alpha': [1.0, 3.0], 'hidden': [(32,), (64, 64)], 'class_weight_power': [0.0, 0.5]})
    print(f'Kleine Suche: {GRID} (volle Suche: train_mirror.py --tune)')
    try:
        tuning = grid_search(dev, dev_aug, GRID, params=PARAMS_MLP, **CV_KW).drop(columns=['params', 'summary'])
    except ValueError as err:
        print('Suche nicht möglich:', err)
if tuning is not None:
    print(f'{len(tuning)} Kombinationen; die 5 besten nach CV-Macro-F1:')
    display(tuning.sort_values('macro_f1_mean', ascending=False).head(5).round(3).reset_index(drop=True))'''),
        new_markdown_cell('''\
## Ablation: Was bringt welche Zutat?

In einer **Ablationsstudie** schaltet man Bausteine einzeln an oder ab und misst die Wirkung – hier jeweils per CV-Macro-F1
auf echten, ungespiegelten Menschen-Partien:

| Variante | Beschreibung |
|---|---|
| `none` | ohne Datenanreicherung |
| `mirror` | mit Spiegel-Augmentation (links/rechts, oben/unten, 180°) |
| `soldier_0.1` / `soldier_0.3` | Spiegelung + Soldat-Bot-Daten mit Gewicht 0,1 bzw. 0,3 |
| `class_weights_0.5` | Spiegelung + halbe Klassengewichte (gewählt, Standard in `config.py`) |
| `class_weights` | Spiegelung + volle Klassengewichte (seltene Aktionen zählen mehr) |

Eine Zutat lohnt sich nur, wenn ihr Balken **über die Fehlerbalken** (± Standardabweichung) der Vergleichsvariante hinausragt.
Die volle Studie macht `python ml/scripts/ablation.py` (Ergebnis `models/ablation.csv`); wie `train_mirror.py` lässt sie die finalen
Testpartien weg (gleicher Split und Seed). Rechnet das Notebook selbst, nutzt es ebenfalls nur die Partien ohne die Testpartien. Den Vergleich der Bots im Spiel
(Mirror gegen Regel-Bots und Adaptiv) übernimmt das ELO-Turnier in Notebook 05.'''),
        new_code_cell('''\
ABLATION_LABELS = {'none': 'ohne Augmentation', 'mirror': 'Spiegelung', 'soldier_0.1': 'Spiegelung + Soldat 0,1',
                   'soldier_0.3': 'Spiegelung + Soldat 0,3', 'class_weights_0.5': 'Spiegelung + halbe Klassengewichte',
                   'class_weights': 'Spiegelung + volle Klassengewichte'}
ablation = cached_csv('ablation.csv', 'ml/scripts/ablation.py')
if ablation is None:
    no_cw = {'class_weight_power': 0.0}   # wie ablation.py: nur die genannte Zutat ändert sich
    variants = [('none', None, None, no_cw)]
    if dev_aug is not None:
        variants += [('mirror', dev_aug, None, no_cw),
                     ('class_weights_0.5', dev_aug, None, {'class_weight_power': 0.5}),
                     ('class_weights', dev_aug, None, {'class_weight_power': 1.0})]
        extra_bots = bots_df[~bots_df['match'].isin(owner_df['match'].unique())]   # Partien ohne den Besitzer
        if len(extra_bots):
            variants.append(('soldier_0.3', dev_aug, 0.3, no_cw))
    rows = []
    for name, aug_part, bot_w, extra in variants:
        try:
            s = summarize(cross_validate(dev, aug_part, df_bots=extra_bots if bot_w else None, bot_weight=bot_w or 0.0,
                                         params={**PARAMS_MLP, **extra}, k=K, min_rows=MIN_ROWS, seed=config.SEED))
        except ValueError as err:
            print(f'{name}: nicht möglich ({err})')
            continue
        rows.append({'variant': name, 'macro_f1_mean': s['macro_f1'][0], 'macro_f1_std': s['macro_f1'][1],
                     'accuracy_mean': s['accuracy'][0], 'balanced_accuracy_mean': s['balanced_accuracy'][0],
                     'fire_f1_mean': s['fire_f1'][0]})
    ablation = pd.DataFrame(rows)
if len(ablation):
    display(ablation.round(3))
    fig, ax = plt.subplots(figsize=(8, 3.8))
    names = [ABLATION_LABELS.get(v, v) for v in ablation['variant']]
    ax.bar(names, ablation['macro_f1_mean'], yerr=ablation['macro_f1_std'], capsize=5, color='#1f77b4')
    ax.set_ylabel('CV-Macro-F1 (Mittel ± Std)')
    ax.set_title('Ablation: Beitrag der einzelnen Zutaten')
    plt.xticks(rotation=20, ha='right')
    plt.tight_layout()
    plt.show()
    best = ablation.loc[ablation['macro_f1_mean'].idxmax()]
    print(f'Beste Variante: {ABLATION_LABELS.get(best["variant"], best["variant"])} '
          f'(Macro-F1 {best["macro_f1_mean"]:.3f} ± {best["macro_f1_std"]:.3f})')'''),
        new_markdown_cell('''\
## Lernkurve: Lohnen sich mehr Partien?

Die Testfolds bleiben fest; trainiert wird nur mit einem Teil (25 %, 50 %, 75 %, 100 %) der übrigen Partien, mehrfach mit zufälliger Auswahl.
Steigt die Kurve am rechten Ende noch deutlich, bringen **mehr eigene Partien** voraussichtlich ein besseres Modell. Ist sie flach,
liegt die Grenze eher bei den Merkmalen oder beim Modell. Das Streuband zeigt ± eine Standardabweichung.
Das Ergebnis wird als `learning_curve.csv` in `MODELS_DIR` gespeichert.'''),
        new_code_cell('''\
from tankml.cv import learning_curve

lc = cached_csv('learning_curve.csv', 'Notebook 04')
if lc is None:
    fractions, repeats = ((0.5, 1.0), 1) if QUICK else ((0.25, 0.5, 0.75, 1.0), 2)
    try:
        lc = learning_curve(dev, dev_aug, fractions=fractions, repeats=repeats, params=PARAMS_MLP, **CV_KW)
        lc.to_csv(MODELS_DIR / 'learning_curve.csv', index=False)
    except ValueError as err:
        print('Lernkurve nicht möglich:', err)
if lc is not None and len(lc):
    display(lc.round(3))
    fig, ax = plt.subplots(figsize=(7, 3.8))
    ax.plot(lc['n_matches'], lc['macro_f1_mean'], marker='o', label='CV-Macro-F1')
    ax.fill_between(lc['n_matches'], lc['macro_f1_mean'] - lc['macro_f1_std'], lc['macro_f1_mean'] + lc['macro_f1_std'],
                    alpha=0.25, label='± Standardabweichung')
    ax.set_xlabel('Trainingspartien (Mittel je Fold)')
    ax.set_ylabel('Macro-F1')
    ax.set_title('Lernkurve des Mirror')
    ax.legend()
    plt.show()
    if len(lc) >= 2:
        gain = lc['macro_f1_mean'].iloc[-1] - lc['macro_f1_mean'].iloc[-2]
        noise = lc['macro_f1_std'].iloc[-1]
        if gain > max(0.01, noise / 2):
            print(f'Die Kurve steigt am Ende noch (+{gain:.3f}): Mehr eigene Partien lohnen sich voraussichtlich.')
        else:
            print(f'Die Kurve ist am Ende flach ({gain:+.3f}, Streuung {noise:.3f}): Mehr Partien allein bringen wenig; '
                  'eher Merkmale oder Modell verbessern.')'''),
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
                       hidden=PARAMS_MLP['hidden'], max_iter=PARAMS_MLP['max_iter'])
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
        new_markdown_cell('### Hyperparameter des Elite\n\n'
                          'Auch der Elite trägt seine Hyperparameter als `meta.hyperparams` im Modell: die Netzwerte (wie beim Mirror) und unter '
                          '`selfplay` die Werte des Lernens aus Selbstspiel (Halbwertszeit, Fenster, β, Gewichtsgrenze, Anteil der Selbstspiel-Züge, '
                          'Runden, Partien, Testpartien). Die Voreinstellungen stehen in `tankml/config.py` (`SELFPLAY_PARAMS`). '
                          'Wurde keine Runde übernommen, ist der Elite noch der Mirror und hat keinen `selfplay`-Teil.'),
        new_code_cell('''\
hp_elite = dict((elite.get('meta') or {}).get('hyperparams') or {})
selfplay_hp = hp_elite.pop('selfplay', None)
display(pd.Series(hp_elite, name='Netz').astype(str).to_frame())
if selfplay_hp:
    display(pd.Series(selfplay_hp, name='Selbstspiel').astype(str).to_frame())
else:
    print('Kein Kandidat übernommen: Der Elite ist noch der Mirror (keine Selbstspiel-Parameter).')'''),
        new_markdown_cell('''\
## Fazit

* **Mirror:** Neben der Genauigkeit stehen Macro-F1, F1 je Aktion und je Teilaufgabe sowie die Kreuzvalidierung (Mittel ± Std). Die Hyperparameter-Suche
  und die Ablation begründen die gewählten Einstellungen, die Lernkurve sagt, ob mehr Partien lohnen.
* **Elite:** lernt aus Selbstspiel; ob er wirklich besser wird, zeigt die ELO-Bewertung in Notebook 05.

Ob die Modelle gut genug sind, entscheidet die Evaluation in Notebook 05: Kennzahlen auf *ungesehenen* Testpartien, ELO-Turnier und Generalisierung.'''),
    ]
    save('04_modeling.ipynb', c)


# ---------------------------------------------------------------- 05 Evaluation

def nb05():
    c = standard_start('# Phase 5: Evaluation (Bewertung)',
                       'Wir prüfen die gespeicherten Modelle (aus Notebook 04) ehrlich: Kennzahlen auf Testpartien (Genauigkeit, Macro-F1), '
                       'Turnier gegen die anderen Stufen, **ELO-Bewertung** mit Konfidenzintervall, **Generalisierung** auf unbekannte '
                       'Karten und Gegner und Abgleich mit den Erfolgskriterien aus Notebook 01.',
                       extra_params=RECOMPUTE_PARAM)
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
                          'Bewertet wird auf **denselben Testpartien wie beim Training**: `mirror_metrics.json` (von `train_mirror.py` oder Notebook 04) '
                          'speichert ihre Partie-IDs (`test_matches`), und die Daten werden genauso ausgewählt (alle Menschen oder nur `OWNER_NAME`, laut '
                          '`meta` des Modells). Diese Partien wurden nie zum Training benutzt – auch nicht in Kreuzvalidierung oder Hyperparameter-Suche. '
                          'Fehlt die Liste (älteres Modell), wird der Split wie in Notebook 04 neu bestimmt; das stimmt nur, wenn seither keine Partien dazukamen.\n\n'
                          'Berichtet werden die Genauigkeit (richtige Aktion), die **Top-3-Genauigkeit** (richtige Aktion unter den 3 wahrscheinlichsten), '
                          '**Macro-F1**, **F1 Feuern** und die Konfusionsmatrix (Erklärung der Kennzahlen in Notebook 04).'),
        new_code_cell('''\
import json
from tankml.metrics import classification_metrics, flat_scalars
from tankml.prepare import clean, select_owner, split_by_match

meta = mirror.get('meta') or {}
all_humans = bool(meta.get('allHumans', meta.get('owner') == 'alle Menschen'))
eval_df = clean(select_owner(df, None) if all_humans else owner_df)
print('Daten wie beim Training:', 'alle Menschen' if all_humans else f'nur {OWNER_NAME}')
try:
    saved_test = json.loads((MODELS_DIR / 'mirror_metrics.json').read_text(encoding='utf-8')).get('test_matches')
except (OSError, ValueError):
    saved_test = None
if saved_test:
    missing = sorted(set(saved_test) - set(eval_df['match']))
    if missing:
        print(f'Warnung: {len(missing)} Testpartien aus mirror_metrics.json fehlen in den Aufnahmen: {missing}')
    is_test = eval_df['match'].isin(saved_test)
    print(f'Testpartien aus mirror_metrics.json: {int(eval_df.loc[is_test, "match"].nunique())}')
else:
    split_test = split_by_match(eval_df, seed=config.SEED)[2]['match'].unique()
    is_test = eval_df['match'].isin(split_test)
    print('Hinweis: mirror_metrics.json ohne test_matches – Testpartien wie in Notebook 04 neu bestimmt '
          '(gilt nur, wenn seit dem Training keine Partien dazukamen).')
test_rows, rest_rows = eval_df[is_test], eval_df[~is_test]
missing_f = [f for f in mirror['features'] if f not in eval_df.columns]
assert not missing_f, f'Merkmale fehlen in den Daten: {missing_f}'
proba = np.array([forward(mirror, row) for row in test_rows[mirror['features']].to_numpy(dtype=float)])
y_test = test_rows['action'].to_numpy(dtype=int)
m_test = classification_metrics(y_test, proba, np.arange(config.ACTION_COUNT))
res = m_test
majority = int(rest_rows['action'].mode()[0])
base = float(np.mean(y_test == majority))
print(f'Genauigkeit  : {m_test["accuracy"]:.1%}')
print(f'Top-3        : {m_test["top3"]:.1%}')
print(f'Basislinie   : {base:.1%}   (immer die häufigste Aktion der übrigen Partien)')
print(f'Testzeilen   : {len(y_test)}')
flat = flat_scalars(m_test)
display(pd.Series({'Genauigkeit': flat['accuracy'], 'Balanced Accuracy': flat['balanced_accuracy'],
                   'Macro-F1': flat['macro_f1'], 'Weighted-F1': flat['weighted_f1'], 'F1 Drehen': flat['turn_f1'],
                   'F1 Fahren': flat['move_f1'], 'F1 Feuern': flat['fire_f1'], 'Log-Loss': flat['log_loss'],
                   'Top-3': flat['top3']}, name='Testpartien (exportiertes Modell)').round(3).to_frame())'''),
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
        new_markdown_cell('## Turnier der Stufen (inkl. Adaptiv)\n\n'
                          'Jeder tritt gegen jeden an (Duelle, beide Startplätze, mehrere Seeds). Sieger eines Duells ist, wer mehr Abschüsse hat; '
                          'bei Gleichstand gilt unentschieden (zählt nicht als Sieg). Zu jeder Siegquote gehört ein **Wilson-Konfidenzintervall**: '
                          'Es zeigt, wie unsicher die Quote bei wenigen Spielen ist. Ein Intervall, das 50 % einschließt, bedeutet: kein klarer Unterschied.\n\n'
                          'Gemessen wird genau der Bot, der im Spiel antritt: Mirror und Elite ziehen ihre Aktion zufällig aus ihren Wahrscheinlichkeiten '
                          '(Temperatur 1, über die Seeds reproduzierbar). Würden sie immer die wahrscheinlichste Aktion nehmen, schössen sie nie: '
                          'Feuern ist in keiner Lage die häufigste Aktion, kommt aber regelmäßig vor.\n\n'
                          '**Adaptiv** nimmt teil wie im Spiel: Er startet als Soldat und wechselt je nach Spielstand die Stufe '
                          '(er lädt Spiegel und Elite aus `MODELS_DIR`).'),
        new_code_cell('''\
import json
from tankml.evaluate import tournament, tournament_entrants
from tankml.sim import SimulatorPool

# Jeder Bot spielt wie im Spiel: Mirror und Elite ziehen ihre Aktion zufällig (Temperatur 1, über die Seeds reproduzierbar).
entrants, notes = tournament_entrants(MODELS_DIR, early_generation=True)
entrants['adaptive'] = {'policy': 'level', 'level': 'adaptive'}
for note in notes:
    print(note)

SEEDS, SECONDS, WORKERS = (range(1, 3), 10, 2) if QUICK else (range(1, 11), 60, 4)
print(f'Teilnehmer: {list(entrants)}; {len(SEEDS)} Seeds x 2 Startplätze, {SECONDS} s je Partie')
with SimulatorPool(WORKERS) as pool:
    table = tournament(pool, entrants, SEEDS, seconds=SECONDS, models_dir=MODELS_DIR)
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
        new_markdown_cell('''\
## ELO-Bewertung

Siegquoten hängen davon ab, gegen wen man spielt. Eine **ELO-Zahl** fasst alle Duelle zu einer Skala zusammen: Der Unterschied
zweier Zahlen sagt die erwartete Siegquote voraus, $P(A \\text{ schlägt } B) = 1 / (1 + 10^{(E_B - E_A)/400})$.
Berechnet wird sie per **Bradley-Terry-Modell** (Maximum Likelihood) aus einem Turnier jeder gegen jeden; Unentschieden zählen halb,
der **Soldat ist auf 1000 festgelegt** (Anker); jeder Teilnehmer bekommt zur Stabilisierung ein virtuelles Unentschieden gegen den Soldaten (sonst hätte ein ungeschlagener Teilnehmer eine unendliche ELO-Zahl).

Im Pool sind Rookie, Soldat, Adaptiv, Spiegel, Elite **und jede gespeicherte Trainingsrunde** `elite_round_N.json`. So misst man den
Elite nicht nur gegen seinen direkten Vorgänger (das kann zyklisch werden: B schlägt A, C schlägt B, A schlägt C), sondern gegen einen
festen Pool. Das **95-%-Konfidenzintervall** kommt aus einem Bootstrap: Die Partien je Paar werden 200-mal neu gezogen.

Die vollständige Bewertung macht `python ml/scripts/evaluate.py` (Ergebnis `models/elo.csv`); liegt die Datei vor, liest das Notebook sie.'''),
        new_code_cell('''\
from tankml.elo import checkpoint_pool, elo_bootstrap, elo_progress

elo = cached_csv('elo.csv', 'ml/scripts/evaluate.py oder diesem Notebook')
if elo is None:
    pool_entrants, pool_notes = checkpoint_pool(MODELS_DIR)
    for note in pool_notes:
        print(note)
    ELO_SEEDS, ELO_SECONDS = (range(1, 2), 10) if QUICK else (range(1, 5), 60)
    print(f'ELO-Turnier: {list(pool_entrants)}; {len(ELO_SEEDS)} Seeds je Paar und Startplatz, {ELO_SECONDS} s je Partie')
    with SimulatorPool(WORKERS) as pool:
        elo_table = tournament(pool, pool_entrants, ELO_SEEDS, seconds=ELO_SECONDS, models_dir=MODELS_DIR)
    elo = elo_bootstrap(elo_table, n=50 if QUICK else 200)
    elo.to_csv(MODELS_DIR / 'elo.csv', index=False)
elo = elo.sort_values('elo', ascending=False).reset_index(drop=True)
display(elo.round(0))
fig, ax = plt.subplots(figsize=(8, 0.45 * len(elo) + 1.2))
ypos = np.arange(len(elo))[::-1]
ax.errorbar(elo['elo'], ypos, xerr=[elo['elo'] - elo['ci_lo'], elo['ci_hi'] - elo['elo']], fmt='o', capsize=4)
ax.axvline(1000, color='gray', linestyle='--', label='Soldat = 1000')
ax.set_yticks(ypos)
ax.set_yticklabels(elo['entrant'])
ax.set_xlabel('ELO (95-%-Konfidenzintervall)')
ax.set_title('ELO aller Teilnehmer')
ax.legend()
plt.tight_layout()
plt.show()'''),
        new_markdown_cell('### ELO-Kurve je Trainingsrunde\n\n'
                          'Jede gespeicherte Runde des Elite bekommt eine eigene ELO-Zahl im selben Pool. Steigt die Kurve, wird der Elite '
                          'wirklich stärker – gegen alle, nicht nur gegen seinen Vorgänger. Das Band ist das 95-%-Konfidenzintervall.'),
        new_code_cell('''\
rounds = pd.DataFrame(elo_progress(elo.set_index('entrant')['elo']))
if rounds.empty:
    print('Keine elite_round_N.json im Pool (zuerst Notebook 04 oder train_elite.py ausführen).')
else:
    ci = elo.set_index('entrant').loc[[f'elite_round_{r}' for r in rounds['round']]]
    display(rounds.assign(ci_lo=ci['ci_lo'].values, ci_hi=ci['ci_hi'].values).round(0))
    fig, ax = plt.subplots(figsize=(7, 3.8))
    ax.plot(rounds['round'], rounds['elo'], marker='o', label='Elite-Runde')
    ax.fill_between(rounds['round'], ci['ci_lo'].values, ci['ci_hi'].values, alpha=0.25, label='95-%-Intervall')
    ax.axhline(1000, color='gray', linestyle='--', label='Soldat')
    ax.set_xlabel('Trainingsrunde')
    ax.set_ylabel('ELO')
    ax.set_title('ELO je Trainingsrunde')
    ax.legend()
    plt.show()'''),
        new_markdown_cell('''\
## Generalisierung: unbekannte Karten und Gegner (Überanpassung prüfen)

Ein Modell, das nur die Trainingssituationen auswendig kann, bricht in neuen Lagen ein (**Überanpassung**, *Overfitting*).
Jede Partie hat schon eine Zufallskarte; hier kommen ungewohnte Bedingungen dazu, alle mit Seeds ab 20000, die nie im Training vorkamen:

| Szenario | Karte | Gegner |
|---|---|---|
| `standard` | normale Zufallskarte | Soldat (Vergleichswert) |
| `open` | keine inneren Wände | Soldat |
| `dense` | doppelt so viele Hindernisse | Soldat |
| `vs_camper` | normal | **Camper**: steht, dreht sich zum Gegner, schießt bei Sichtlinie |
| `vs_random` | normal | **Zufall**: gleichverteilte Zufallsaktion |

Camper und Zufall gibt es nur hier im Simulator, nie im Training oder in der Lobby. Verglichen wird jeweils mit `standard`:
Ein kleiner Abfall ist normal, ein Einbruch um 20 Prozentpunkte oder mehr deutet auf Überanpassung hin. Der Soldat (Regeln) dient als Referenz. Je Szenario und Teilnehmer gibt es nur wenige Partien (Seeds × 2 Startplätze); kleine Unterschiede sind deshalb Zufall.'''),
        new_code_cell('''\
from tankml.evaluate import GENERALIZATION_SCENARIOS, generalization

gen = cached_csv('generalization.csv', 'Notebook 05')
if gen is None:
    gen_entrants = {'soldier': {'policy': 'rules', 'level': 'soldier'}}
    gen_entrants.update({k: v for k, v in entrants.items() if k in ('mirror', 'elite')})
    GEN_SEEDS, GEN_SECONDS = ([1], 10) if QUICK else (range(1, 6), 60)
    with SimulatorPool(WORKERS) as pool:
        gen = generalization(pool, gen_entrants, GEN_SEEDS, seconds=GEN_SECONDS, models_dir=MODELS_DIR)
    gen.to_csv(MODELS_DIR / 'generalization.csv', index=False)
order = [sc for sc, _, _ in GENERALIZATION_SCENARIOS]
win = gen.pivot(index='scenario', columns='entrant', values='win_rate').reindex(order)
delta = win - win.loc['standard']
print('Siegquote je Szenario:')
display(win.round(2))
print('Abweichung zu standard (Prozentpunkte / 100):')
display(delta.round(2))
if gen['fallbacks'].sum():
    print(f'Hinweis: {int(gen["fallbacks"].sum())} Partien fielen auf Standarddichte zurück (Karte nicht erzeugbar).')
ax = win.plot.bar(figsize=(9, 3.8), rot=0)
ax.set_ylim(0, 1)
ax.set_ylabel('Siegquote')
ax.set_title('Generalisierung: Siegquote je Szenario')
plt.tight_layout()
plt.show()
for name in win.columns:
    worst = delta[name].drop('standard').idxmin()
    drop = max(-delta.loc[worst, name], 0.0) + 0.0
    if name == 'soldier':
        print(f'soldier: Referenz (Regel-Bot, nichts gelernt); größter Abfall {drop:.0%} in {worst}.')
    elif drop >= 0.2:
        print(f'{name}: deutlicher Einbruch in {worst} ({drop:.0%} weniger als standard) – Hinweis auf Überanpassung.')
    else:
        print(f'{name}: kein deutlicher Einbruch (größter Abfall {drop:.0%} in {worst}) – verallgemeinert ordentlich.')'''),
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
        new_markdown_cell('## Abgleich mit den Erfolgskriterien\n\n`build_progress` fasst alles zusammen und prüft die Kriterien aus Notebook 01; `write_progress` schreibt `progress.json` für die Fortschrittsseite des Spiels. '
                          'Das Spiegel-Kriterium ist über die Genauigkeit festgelegt; weil die Genauigkeit bei ungleich verteilten Aktionen täuschen kann, '
                          'wird **zusätzlich der Macro-F1** berichtet (aus `mirror_metrics.json`). Für den Elite steht neben den Siegquoten die ELO-Zahl.'),
        new_code_cell('''\
from tankml.evaluate import build_progress, write_progress

progress = build_progress(recs, OWNER_NAME, table, MODELS_DIR, elo=elo)
crit = progress['criteria']
mir = progress['mirror']
acc = mir['accuracy']
print(f'Mirror: Genauigkeit {acc:.1%} gegen Ziel {crit["mirrorTarget"]:.0%} -> {"erreicht" if crit["mirrorMet"] else "NICHT erreicht"}')
if mir['macroF1'] is not None:
    cv_txt = f', Kreuzvalidierung {mir["cvMacroF1"][0]:.3f} ± {mir["cvMacroF1"][1]:.3f}' if mir['cvMacroF1'] else ''
    print(f'        zusätzlich Macro-F1 {mir["macroF1"]:.3f} (Test{cv_txt}), F1 Feuern {mir["fireF1"]:.3f}')
elo_s = elo.set_index('entrant')['elo']
if 'elite' in elo_s:
    print(f'Elite: ELO {elo_s["elite"]:.0f} (Soldat 1000' + (f', Spiegel {elo_s["mirror"]:.0f}' if 'mirror' in elo_s else '') + ')')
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
* **Mirror:** Neben der Genauigkeit zählt der **Macro-F1**: Er zeigt, ob auch seltene Aktionen (z. B. Feuern) getroffen werden. Ein F1 Feuern nahe 0 heißt: Wann der Besitzer schießt, ist aus den Merkmalen kaum vorhersagbar.
* **Elite:** Mit nur wenigen Spielen je Paar sind die Konfidenzintervalle breit. Überlappen sie sich, darf man nicht behaupten, einer sei besser. Die **ELO-Kurve je Runde** zeigt den Fortschritt gegen einen festen Pool. Mehr Runden (`train_elite.py`) und mehr Turnierspiele (`evaluate.py`) verbessern beides.
* **Generalisierung:** Bricht die Siegquote auf offenen oder dichten Karten oder gegen Camper/Zufall stark ein, hat das Modell Eigenheiten der Trainingssituation gelernt (Überanpassung).
* Grenzen: Das Selbstspiel misst nur gegen wenige Gegner, und menschliches Verhalten enthält Zufall, den kein Modell vorhersagen kann.'''),
    ]
    save('05_evaluation.ipynb', c)


# ---------------------------------------------------------------- 06 Bereitstellung

def nb06():
    c = standard_start('# Phase 6: Bereitstellung (Deployment)',
                       'Die Modelle sind trainiert und bewertet. Jetzt prüfen wir, dass das Spiel sie tatsächlich laden und ausführen kann, '
                       '**schnell genug** für Echtzeit ist (Inferenzzeit) und beschreiben, wie man gegen die Stufen spielt.')
    c += [
        new_markdown_cell('## Export\n\nIn Notebook 04 hat `export_mlp` die Modelle als JSON geschrieben (`mirror.json`, `elite.json`). Das Format `tank-mlp` enthält die Merkmalsnamen, '
                          'Mittelwert und Standardabweichung (für die Skalierung), alle Schichten mit Gewichten (`W`), Biases (`b`) und Aktivierung sowie Metadaten. '
                          'Das Spiel braucht daher keinen Python-Code und keine Bibliothek, nur eine Matrixmultiplikation je Schicht.\n\n'
                          'Zum Format gehört `meta.hyperparams`: die Hyperparameter, mit denen das Modell trainiert wurde (aus `tankml/config.py`; '
                          'beim Elite zusätzlich `selfplay`). Das Spiel ignoriert sie, für die Nachvollziehbarkeit sind sie Gold wert.'),
        new_code_cell('''\
from tankml.export import load_exported

for name in ('mirror', 'elite'):
    path = MODELS_DIR / f'{name}.json'
    if not path.is_file():
        print(f'{name}: {path} fehlt (Notebook 04 ausführen)')
        continue
    m = load_exported(path)
    shape = ' -> '.join([str(len(m['features']))] + [str(len(L['b'])) for L in m['layers']])
    print(f'{name:7s} {path.stat().st_size / 1024:6.0f} KB, Schichten {shape}, Merkmalsversion {m["featuresVersion"]}')
    hp = dict((m.get('meta') or {}).get('hyperparams') or {})
    selfplay_hp = hp.pop('selfplay', None)
    print(f'        meta.hyperparams: {hp if hp else "(keine – älteres Modell)"}')
    if selfplay_hp:
        print(f'        meta.hyperparams.selfplay: {selfplay_hp}')'''),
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
## Prüfung 4: Inferenzzeit – ist das Netz echtzeitfähig?

Der Server simuliert mit 60 Schritten pro Sekunde, ein Tick hat also **16,7 ms**. Ein Bot entscheidet alle 6 Ticks, das
**Budget je Entscheidung ist 100 ms**. Damit mehrere Bots und die Spielphysik in einen Tick passen, sollte eine Entscheidung nur einen
winzigen Bruchteil davon brauchen.

`server/bench/inference.js --json` misst im Node-Server je Entscheidung die ganze Kette: Sicht aufbauen, Merkmale berechnen und
`policy.decide` (beim MLP: Skalieren, Vorwärtsdurchlauf, Aktion ziehen), an Zuständen einer echten Headless-Partie. Berichtet werden Mittelwert,
Median (p50), 99-%-Quantil (p99) und Maximum in Mikrosekunden (µs; 1 ms = 1000 µs). Gemessen werden die Modelle in `models/` des Projekts
(so wie der Server sie lädt). **Adaptiv** wird mit gleichbleibender Spielstatistik gemessen und bleibt deshalb auf der **Soldat-Stufe**.
Kurz auch per `npm run bench`.'''),
        new_code_cell('''\
import json
import subprocess

DECISIONS = 300 if QUICK else 3000
cmd = ['node', str(config.REPO_ROOT / 'server' / 'bench' / 'inference.js'), '--decisions', str(DECISIONS), '--json']
bench = json.loads(subprocess.run(cmd, capture_output=True, text=True, check=True).stdout)
MODELS_DIR.mkdir(parents=True, exist_ok=True)
(MODELS_DIR / 'inference.json').write_text(json.dumps(bench, indent=1), encoding='utf-8')
NAMES = {'rules': 'Soldat (Regeln)', 'mirror': 'Spiegel (MLP)', 'elite': 'Elite (MLP)',
         'adaptive': 'Adaptiv (gemessen auf Soldat-Stufe)'}
budget_us, tick_us = bench['budgetMs'] * 1000, bench['tickMs'] * 1000
inference = pd.DataFrame([{'Bot': NAMES.get(k, k), 'Mittel (µs)': v['meanUs'], 'p50 (µs)': v['p50Us'],
                           'p99 (µs)': v['p99Us'], 'Max (µs)': v['maxUs'],
                           'Anteil am Budget 100 ms (p99)': f'{v["p99Us"] / budget_us:.3%}',
                           'Anteil an einem Tick 16,7 ms (p99)': f'{v["p99Us"] / tick_us:.2%}'}
                          for k, v in bench['policies'].items()]).set_index('Bot')
print(f'{bench["decisions"]} Entscheidungen je Bot; davon Merkmale berechnen im Mittel {bench["featuresMeanUs"]} µs')
display(inference)
fig, ax = plt.subplots(figsize=(8, 3.4))
x = np.arange(len(inference))
ax.bar(x - 0.2, inference['Mittel (µs)'], 0.4, label='Mittel')
ax.bar(x + 0.2, inference['p99 (µs)'], 0.4, label='p99')
ax.set_xticks(x)
ax.set_xticklabels(inference.index, rotation=15, ha='right')
ax.set_ylabel('Mikrosekunden je Entscheidung')
ax.set_title('Inferenzzeit je Entscheidung (Budget: 100 000 µs)')
ax.legend()
plt.tight_layout()
plt.show()
worst = max(v['p99Us'] for v in bench['policies'].values())
bots_per_tick = int(tick_us // max(worst, 1e-9))
print(f'Langsamste Entscheidung (p99): {worst:.0f} µs = {worst / budget_us:.3%} des Budgets. '
      f'In einen einzigen Tick (16,7 ms) passten rechnerisch über {bots_per_tick} solcher Entscheidungen -> echtzeitfähig.')'''),
        new_markdown_cell('''\
## Einsatz im Spiel

1. Die Dateien liegen im Ordner `models/` im Projekt (bei eigenen Daten schreibt Notebook 04 direkt dorthin; im Demo-Modus nicht, damit nichts überschrieben wird).
2. Server starten: `npm start`, dann im Browser die Lobby öffnen.
3. In der Lobby einen Bot hinzufügen und die Stufe wählen: **Rookie**, **Soldat**, **Mirror** (dein Stil), **Elite** (per Selbstspiel verbessert) oder **Adaptiv** (passt sich dir an).
4. Nach jedem Spieltag liegen neue Aufnahmen in `data/recordings/`. Mit `python ml/scripts/train_mirror.py --tune --cv` und `python ml/scripts/train_elite.py` (oder diesen Notebooks) trainiert man neu, `python ml/scripts/evaluate.py` aktualisiert `models/progress.json`; die Seite `/progress.html` zeigt den Fortschritt.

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
