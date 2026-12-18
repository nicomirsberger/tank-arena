"""Elite: Lernen aus den eigenen Partien (gewichtetes Nachahmungslernen aus Selbstspiel).

Ablauf einer Runde: Der aktuelle Elite spielt viele Partien. Jeder seiner Züge bekommt eine Bewertung G aus dem,
was in den nächsten Sekunden passiert (eigener Abschuss +1, eigener Tod -1, je weiter weg, desto weniger).
Daraus wird ein Gewicht: Züge vor einem Abschuss zählen mehr, Züge vor dem eigenen Tod weniger. Ein neues Modell
lernt die Züge des Besitzers (Gewicht 1) und diese gewichteten Züge. Es wird nur übernommen, wenn es auf festen
Testpartien mindestens so gut ist wie das bisherige.
"""
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

from .io import load_recording
from .prepare import clean

HALF_LIFE = 1.0     # s: nach dieser Zeit zählt ein Ereignis nur noch halb
WINDOW = 3.0        # s: spätere Ereignisse zählen gar nicht
BETA = 0.5          # Temperatur der Gewichte (kleiner = stärkere Unterschiede)
W_MAX = 20.0        # höchstes Gewicht eines Zuges
SELF_SHARE = 0.5    # Anteil der Selbstspiel-Züge am gesamten Trainingsgewicht
KEEP_ROUNDS = 3     # Selbstspiel-Daten der letzten Runden bleiben im Training
ROUNDS = 10
MATCHES = 200
SECONDS = 60
BENCH = 40


def credit(t, events, half_life=HALF_LIFE, window=WINDOW):
    """Bewertung G je Zug zur Zeit t: Summe s * 0,5^((t_e - t) / half_life) über Ereignisse mit t < t_e <= t + window.

    `events`: Liste (t_e, s) des lernenden Panzers (s = +1 Abschuss, -1 eigener Tod)."""
    t = np.asarray(t, dtype=float)
    G = np.zeros(len(t))
    for t_e, s in events:
        dt = float(t_e) - t
        inside = (dt > 0) & (dt <= window + 1e-9)
        G[inside] += float(s) * 0.5 ** (dt[inside] / half_life)
    return G


def learner_events(events_df, tank):
    """Ereignisse eines Panzers aus `Recording.events`: Abschuss eines anderen +1, eigener Tod (auch Selbsttreffer) -1."""
    out = []
    if events_df is None or not len(events_df):
        return out
    for t, name, data in zip(events_df['t'], events_df['name'], events_df['data']):
        if name != 'kill' or not isinstance(data, dict):
            continue
        if data.get('victim') == tank:
            out.append((t, -1.0))
        elif data.get('killer') == tank:
            out.append((t, 1.0))
    return out


def round_weights(G, beta=BETA, w_max=W_MAX):
    """Gewichte w = clip(exp((G - mittel(G)) / beta), 0, w_max); ohne Unterschiede alle genau 1."""
    G = np.asarray(G, dtype=float)
    if not len(G):
        return G.copy()
    A = G - G.mean()
    return np.clip(np.exp(np.minimum(A / beta, np.log(w_max) + 1)), 0.0, w_max)


def opponent_pool(mirror, elite):
    """Gegner im Wechsel: Rookie, Soldat, Mirror, letzter übernommener Elite (alle wie im Spiel, nicht greedy)."""
    return [{'policy': 'rules', 'level': 'rookie'}, {'policy': 'rules', 'level': 'soldier'},
            {'policy': 'mlp', 'model': mirror}, {'policy': 'mlp', 'model': elite}]


def play_round(model, mirror, sim, round_no, matches=MATCHES, seconds=SECONDS, seed=0,
               half_life=HALF_LIFE, window=WINDOW, beta=BETA, w_max=W_MAX):
    """Selbstspiel einer Runde -> Zeilen des Lernenden mit Spalte ``weight`` (leer, wenn nichts Brauchbares).

    Die Partien werden in einem Temp-Ordner aufgezeichnet (nie in data/). Partie-IDs: ``sp_r<Runde>_<i>``.
    Die Zeilen sind noch nicht ausgerichtet (``clean`` macht das später); ``weight`` gehört zur Aktion der Zeile.
    """
    opponents = opponent_pool(mirror, model)
    learner = {'policy': 'mlp', 'model': model}
    frames, G = [], []
    with tempfile.TemporaryDirectory(prefix='tankml_selfplay_') as tmp:
        jobs = [{'bots': [learner, opponents[i % len(opponents)]], 'seed': seed * 100000 + round_no * 1000 + i,
                 'seconds': seconds, 'out': str(Path(tmp) / f'sp_r{round_no}_{i}.jsonl')} for i in range(matches)]
        for res in sim.map(jobs):
            rec = load_recording(res['file'])
            tank = res['result']['bots'][0]['id']
            rows = rec.samples[rec.samples['tank'] == tank]
            if rows.empty:
                continue
            G.append(credit(rows['t'].to_numpy(), learner_events(rec.events, tank), half_life, window))
            frames.append(rows)
    if not frames:
        return pd.DataFrame()
    out = pd.concat(frames, ignore_index=True)
    if clean(out).empty:
        return pd.DataFrame()
    out['weight'] = round_weights(np.concatenate(G), beta, w_max)
    return out
