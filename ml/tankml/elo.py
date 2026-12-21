"""ELO-Bewertung aus Turnierergebnissen (Bradley-Terry) und Pool aus Bot-Stufen und Checkpoints."""
import json
import math
import re
from pathlib import Path

import numpy as np
import pandas as pd

from .config import MODELS_DIR


def _score_matrix(df):
    """(Teilnehmer, Matrix w): w[i, j] = Siege von i gegen j, Unentschieden zählen halb."""
    names = list(dict.fromkeys(list(df['entrant']) + list(df['opponent'])))
    pos = {n: i for i, n in enumerate(names)}
    w = np.zeros((len(names), len(names)))
    for r in df.itertuples():
        w[pos[r.entrant], pos[r.opponent]] += r.wins + 0.5 * r.draws
    return names, w


def _bradley_terry(w, anchor_idx, prior_games, iters=2000, tol=1e-12):
    """MM-Iteration. Der Anker bekommt `prior_games` virtuelle Unentschieden gegen jeden anderen
    (halber Sieg je Richtung), damit auch ungeschlagene Teilnehmer endliche Werte haben."""
    n = len(w)
    w = w.copy()
    for i in range(n):
        if i != anchor_idx:
            w[i, anchor_idx] += prior_games / 2
            w[anchor_idx, i] += prior_games / 2
    games = w + w.T
    wins = w.sum(axis=1)
    p = np.ones(n)
    for _ in range(iters):
        denom = np.array([sum(games[i, j] / (p[i] + p[j]) for j in range(n) if j != i and games[i, j] > 0)
                          for i in range(n)])
        new = np.where(denom > 0, wins / np.where(denom > 0, denom, 1), p)
        new = new / new[anchor_idx]
        if np.max(np.abs(np.log(new) - np.log(p))) < tol:
            p = new
            break
        p = new
    return p


def _ratings(names, w, anchor, anchor_rating, prior_games):
    if anchor not in names:
        raise ValueError(f'Anker "{anchor}" kommt im Turnier nicht vor.')
    idx = names.index(anchor)
    p = _bradley_terry(w, idx, prior_games)
    return pd.Series(400 * np.log10(p) + anchor_rating, index=names)


def elo_from_tournament(df, anchor='soldier', anchor_rating=1000.0, prior_games=1.0):
    """Elo je Teilnehmer aus dem DataFrame von tournament(). Der Anker erhält `anchor_rating`."""
    names, w = _score_matrix(df)
    return _ratings(names, w, anchor, anchor_rating, prior_games)


def elo_bootstrap(df, n=200, seed=0, anchor='soldier', anchor_rating=1000.0, prior_games=1.0):
    """95-%-Intervalle: Partien je Paar aus den beobachteten Anteilen (Siege/Niederlagen/Unentschieden) neu ziehen."""
    rng = np.random.default_rng(seed)
    names, w = _score_matrix(df)
    base = _ratings(names, w, anchor, anchor_rating, prior_games)
    pairs = []
    for r in df.itertuples():
        if names.index(r.entrant) < names.index(r.opponent) and r.games > 0:
            pairs.append((names.index(r.entrant), names.index(r.opponent), r.wins, r.losses, r.draws, r.games))
    samples = []
    for _ in range(n):
        wb = np.zeros_like(w)
        for i, j, wi, li, di, g in pairs:
            a, b, d = rng.multinomial(g, np.array([wi, li, di]) / g)
            wb[i, j] += a + 0.5 * d
            wb[j, i] += b + 0.5 * d
        samples.append(_ratings(names, wb, anchor, anchor_rating, prior_games).values)
    lo, hi = np.percentile(np.array(samples), [2.5, 97.5], axis=0) if samples else (base.values, base.values)
    return pd.DataFrame({'entrant': names, 'elo': base.values,
                         'ci_lo': np.minimum(lo, base.values), 'ci_hi': np.maximum(hi, base.values)})


def checkpoint_pool(models_dir=MODELS_DIR):
    """Pool fürs ELO-Turnier -> (entrants, Hinweise): Rookie, Soldat, Adaptiv, Spiegel, Elite und jede
    vorhandene elite_round_<n>.json (aufsteigend nach n). elite_gen_*.json gehören nicht dazu."""
    models_dir = Path(models_dir)
    pool = {'rookie': {'policy': 'rules', 'level': 'rookie'}, 'soldier': {'policy': 'rules', 'level': 'soldier'},
            'adaptive': {'policy': 'level', 'level': 'adaptive'}}
    notes = []

    def add(name, path):
        try:
            pool[name] = {'policy': 'mlp', 'model': json.loads(path.read_text(encoding='utf-8'))}
        except (OSError, ValueError) as err:
            notes.append(f'Warnung: {path} nicht lesbar ({err}), wird übersprungen.')

    for name in ('mirror', 'elite'):
        path = models_dir / f'{name}.json'
        if path.is_file():
            if name == 'mirror':
                add(name, path)
        else:
            notes.append(f'Hinweis: {path} fehlt, {name} nimmt nicht am Turnier teil.')
    rounds = sorted(((int(m.group(1)), p) for p in models_dir.glob('elite_round_*.json')
                     if (m := re.fullmatch(r'elite_round_(\d+)\.json', p.name))), key=lambda t: t[0])
    for num, path in rounds:
        add(f'elite_round_{num}', path)
    elite = models_dir / 'elite.json'
    if elite.is_file():
        add('elite', elite)
    return pool, notes


def elo_progress(ratings):
    """[{'round': n, 'elo': x}] aus den elite_round_<n>-Einträgen, aufsteigend nach n."""
    out = []
    for name, value in ratings.items():
        m = re.fullmatch(r'elite_round_(\d+)', str(name))
        if m:
            out.append({'round': int(m.group(1)), 'elo': float(value)})
    return sorted(out, key=lambda r: r['round'])
