"""Elite: Lernen aus den eigenen Partien (gewichtetes Nachahmungslernen aus Selbstspiel).

Ablauf einer Runde: Der aktuelle Elite spielt viele Partien. Jeder seiner Züge bekommt eine Bewertung G aus dem,
was in den nächsten Sekunden passiert (eigener Abschuss +1, eigener Tod -1, je weiter weg, desto weniger).
Daraus wird ein Gewicht: Züge vor einem Abschuss zählen mehr, Züge vor dem eigenen Tod weniger. Ein neues Modell
lernt die Züge des Besitzers (Gewicht 1) und diese gewichteten Züge. Es wird nur übernommen, wenn es auf festen
Testpartien mindestens so gut ist wie das bisherige.
"""
import tempfile
from collections import deque
from pathlib import Path

import numpy as np
import pandas as pd

from .config import SELFPLAY_PARAMS
from .export import export_mlp, load_exported
from .io import load_recording
from .model import train_mlp
from .prepare import build_dataset, clean

# Werte aus config.SELFPLAY_PARAMS (zentral, landen als meta.hyperparams im Elite-Modell)
HALF_LIFE = SELFPLAY_PARAMS['half_life']        # s: nach dieser Zeit zählt ein Ereignis nur noch halb
WINDOW = SELFPLAY_PARAMS['window']              # s: spätere Ereignisse zählen gar nicht
BETA = SELFPLAY_PARAMS['beta']                  # Temperatur der Gewichte (kleiner = stärkere Unterschiede)
W_MAX = SELFPLAY_PARAMS['w_max']                # höchstes Gewicht eines Zuges
SELF_SHARE = SELFPLAY_PARAMS['self_share']      # Anteil der Selbstspiel-Züge am gesamten Trainingsgewicht
KEEP_ROUNDS = SELFPLAY_PARAMS['keep_rounds']    # Selbstspiel-Daten der letzten Runden bleiben im Training
ROUNDS = SELFPLAY_PARAMS['rounds']
MATCHES = SELFPLAY_PARAMS['matches']
SECONDS = SELFPLAY_PARAMS['seconds']
BENCH = SELFPLAY_PARAMS['bench']
BENCH_SEED0 = 10_000   # feste Testpartien: Seeds BENCH_SEED0 .. BENCH_SEED0 + games - 1
SHOTS_BAND = (0.5, 3.0)   # erlaubte Schüsse je Partie relativ zum Besitzer
MOVE_MIN_SHARE = SELFPLAY_PARAMS['move_min_share']   # ein Kandidat muss mindestens halb so viel fahren wie der Mirror (kein Stehen + Schießen)
SELFPLAY_SEED0 = 1_000_000   # Selbstspiel-Seeds liegen weit über den Testpartien (nie dieselben Partien)
NO_DATA_NOTE = 'keine verwertbaren Selbstspiel-Daten'
TOO_LITTLE_DRIVING_NOTE = 'fährt zu wenig'


def selfplay_seed(seed, round_no, i):
    """Seed der i-ten Selbstspiel-Partie einer Runde; eindeutig und nie gleich einem Testpartien-Seed."""
    if not 0 <= i < 1000:
        raise ValueError('Höchstens 1000 Selbstspiel-Partien je Runde.')
    return SELFPLAY_SEED0 + seed * 100_000 + round_no * 1000 + i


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
        jobs = [{'bots': [learner, opponents[i % len(opponents)]], 'seed': selfplay_seed(seed, round_no, i),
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


def benchmark(model, mirror, sim, games=BENCH, seconds=SECONDS):
    """Feste Testpartien gegen Soldat und Mirror (immer dieselben Seeds) -> Kennzahlen.

    Sieg = mehr Abschüsse als der Gegner, Unentschieden zählt halb. score = Mittel der beiden Siegquoten."""
    learner = {'policy': 'mlp', 'model': model}
    opps = {'vsSoldier': {'policy': 'rules', 'level': 'soldier'}, 'vsMirror': {'policy': 'mlp', 'model': mirror}}
    seeds = [BENCH_SEED0 + i for i in range(games)]
    jobs = [{'bots': [learner, opp], 'seed': s, 'seconds': seconds} for opp in opps.values() for s in seeds]
    res = sim.map(jobs)
    out, kills, deaths, shots, dist = {}, 0, 0, 0, 0
    for j, key in enumerate(opps):
        points = 0.0
        for r in res[j * games:(j + 1) * games]:
            me, other = r['result']['bots'][0], r['result']['bots'][1]
            points += 1.0 if me['kills'] > other['kills'] else 0.5 if me['kills'] == other['kills'] else 0.0
            kills += me['kills']
            deaths += me['deaths']
            shots += me['shots']
            dist += me.get('distance', 0)
        out[key] = points / games
    out['kd'] = kills / max(deaths, 1)
    out['shotsPerMatch'] = shots / (2 * games)
    out['distPerMatch'] = dist / (2 * games)
    out['score'] = (out['vsSoldier'] + out['vsMirror']) / 2
    return out


def owner_shots_per_minute(recs, owner, kinds=('human',)):
    """Schüsse pro Minute und Spieler über alle Aufnahmen (0, wenn niemand passt). `owner=None` = alle Spieler."""
    shots, minutes = 0, 0.0
    for r in recs:
        s = r.samples
        mine = s if owner is None else s[s['name'] == owner]
        if kinds is not None:
            mine = mine[mine['kind'].isin(kinds)]
        if mine.empty:
            continue
        tanks = set(int(t) for t in mine['tank'].unique())
        minutes += sum((g['t'].max() - g['t'].min()) / 60 for _, g in mine.groupby('tank'))
        ev = r.events
        shots += sum(1 for n, d in zip(ev['name'], ev['data']) if n == 'shot' and isinstance(d, dict) and d.get('tank') in tanks)
    return shots / minutes if minutes > 0 else 0.0


def accept(candidate, current, owner_spm, seconds=SECONDS, min_dist=None):
    """Übernehmen, wenn mindestens so gut wie bisher, die Schüsse je Partie im erlaubten Band um den Besitzer liegen
    und der Kandidat genug fährt (`min_dist` px je Partie; None = nicht prüfen)."""
    per_match = owner_spm * seconds / 60
    lo, hi = SHOTS_BAND[0] * per_match, SHOTS_BAND[1] * per_match
    if min_dist is not None and candidate.get('distPerMatch', 0) < min_dist:
        return False
    return candidate['score'] >= current['score'] and lo <= candidate['shotsPerMatch'] <= hi


def _row(round_no, stats, accepted):
    return {'round': round_no, 'vsSoldier': stats['vsSoldier'], 'vsMirror': stats['vsMirror'],
            'kd': stats['kd'], 'shotsPerMatch': stats['shotsPerMatch'], 'distPerMatch': stats.get('distPerMatch', 0),
            'accepted': bool(accepted)}


def improve(start_model, owner_df, aug_df, sim, owner_spm, rounds=ROUNDS, matches=MATCHES, seconds=SECONDS,
            bench=BENCH, self_share=SELF_SHARE, keep_rounds=KEEP_ROUNDS, seed=0, work_dir=None, on_round=None,
            hidden=None, max_iter=None, half_life=HALF_LIFE, window=WINDOW, beta=BETA, w_max=W_MAX):
    """Runden-Schleife -> (bestes übernommenes Modell, Verlauf). Zeile 0 = Startmodell (Mirror) auf den Testpartien.

    `on_round(runde, bestes_modell, zeile)` wird nach jeder Zeile aufgerufen (auch Runde 0). Der Mirror-Gegner in
    Selbstspiel und Testpartien ist immer `start_model`."""
    current, cur_stats = start_model, benchmark(start_model, start_model, sim, bench, seconds)
    history = [_row(0, cur_stats, True)]
    min_dist = MOVE_MIN_SHARE * cur_stats.get('distPerMatch', 0)
    if on_round:
        on_round(0, current, history[0])
    replay = deque(maxlen=max(1, keep_rounds))
    aug = aug_df if aug_df is not None and len(aug_df) else None
    with tempfile.TemporaryDirectory(prefix='tankml_elite_') as tmp:
        out_dir = Path(work_dir or tmp)
        for r in range(1, rounds + 1):
            rows = play_round(current, start_model, sim, r, matches, seconds, seed, half_life, window, beta, w_max)
            if rows is not None and len(rows):
                replay.append(rows)
            if not replay:
                row = {**_row(r, cur_stats, False), 'note': NO_DATA_NOTE}
            else:
                ds = build_dataset(owner_df, df_aug=aug, df_weighted=pd.concat(list(replay), ignore_index=True),
                                   weighted_share=self_share, seed=seed)   # gleicher Split-Seed wie train_mirror
                clf = train_mlp(ds, params={'class_weight_power': SELFPLAY_PARAMS['class_weight_power']},
                                hidden=hidden, max_iter=max_iter, seed=seed + r)
                path = out_dir / f'candidate_{r}.json'
                hp = {**clf.hyperparams_, 'selfplay': {
                    'half_life': half_life, 'window': window, 'beta': beta, 'w_max': w_max, 'self_share': self_share,
                    'keep_rounds': keep_rounds, 'rounds': rounds, 'matches': matches, 'seconds': seconds,
                    'bench': bench, 'move_min_share': MOVE_MIN_SHARE}}
                export_mlp(clf, ds.features, ds.mean, ds.std, path, hyperparams=hp)
                cand = load_exported(path)
                stats = benchmark(cand, start_model, sim, bench, seconds)
                ok = accept(stats, cur_stats, owner_spm, seconds, min_dist)
                if ok:
                    cand['meta'] = {**(cand.get('meta') or {}), 'name': 'elite', 'round': r, 'score': stats['score']}
                    current, cur_stats = cand, stats
                row = _row(r, stats, ok)
                if not ok and stats.get('distPerMatch', 0) < min_dist:
                    row['note'] = TOO_LITTLE_DRIVING_NOTE
            history.append(row)
            if on_round:
                on_round(r, current, row)
    return current, history
