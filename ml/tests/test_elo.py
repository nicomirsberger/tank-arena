import json

import numpy as np
import pandas as pd
import pytest

from tankml.config import REPO_ROOT
from tankml.elo import checkpoint_pool, elo_bootstrap, elo_from_tournament, elo_progress


def _table(results):
    """results: {(a, b): (wins, losses, draws)} -> Tournament-DataFrame (beide Richtungen)."""
    rows = []
    for (a, b), (w, l, d) in results.items():
        n = w + l + d
        rows.append({'entrant': a, 'opponent': b, 'wins': w, 'losses': l, 'draws': d, 'games': n, 'win_rate': w / n})
        rows.append({'entrant': b, 'opponent': a, 'wins': l, 'losses': w, 'draws': d, 'games': n, 'win_rate': l / n})
    return pd.DataFrame(rows)


def test_elo_ordering():
    df = _table({('A', 'B'): (9, 1, 0), ('B', 'C'): (9, 1, 0), ('A', 'C'): (10, 0, 0)})
    elo = elo_from_tournament(df, anchor='B')
    assert elo['A'] > elo['B'] > elo['C']
    assert elo['B'] == pytest.approx(1000.0)


def test_elo_finite_with_perfect_record():
    df = _table({('A', 'B'): (10, 0, 0), ('A', 'C'): (10, 0, 0), ('B', 'C'): (5, 5, 0)})
    elo = elo_from_tournament(df, anchor='B')
    assert elo.notna().all() and elo.abs().max() < 1e5


def test_elo_equal_strength_is_equal():
    df = _table({('A', 'B'): (5, 5, 0)})
    elo = elo_from_tournament(df, anchor='A')
    assert elo['B'] == pytest.approx(1000.0, abs=1e-6)


def test_elo_bootstrap_columns():
    df = _table({('A', 'B'): (9, 1, 0), ('B', 'C'): (7, 3, 0), ('A', 'C'): (8, 2, 0)})
    out = elo_bootstrap(df, n=30, seed=0, anchor='B')
    assert list(out.columns) == ['entrant', 'elo', 'ci_lo', 'ci_hi']
    assert (out['ci_lo'] <= out['elo']).all() and (out['elo'] <= out['ci_hi']).all()


def test_checkpoint_pool_without_rounds(tmp_path):
    (tmp_path / 'mirror.json').write_text((REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text())
    pool, notes = checkpoint_pool(tmp_path)
    assert list(pool) == ['rookie', 'soldier', 'adaptive', 'mirror']
    assert pool['adaptive'] == {'policy': 'level', 'level': 'adaptive'}
    assert any('elite.json' in n for n in notes)


def test_checkpoint_pool_sorted_rounds_and_ignores_gen_files(tmp_path):
    tiny = (REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text()
    for name in ('elite', 'elite_round_10', 'elite_round_2', 'elite_gen_3', 'elite_gen_1'):
        (tmp_path / f'{name}.json').write_text(tiny)
    pool, _ = checkpoint_pool(tmp_path)
    assert [k for k in pool if k.startswith('elite')] == ['elite_round_2', 'elite_round_10', 'elite']
    assert not any('gen' in k for k in pool)


def test_checkpoint_pool_skips_broken_file(tmp_path):
    (tmp_path / 'mirror.json').write_text('{kaputt')
    pool, notes = checkpoint_pool(tmp_path)
    assert 'mirror' not in pool and any('Warnung' in n for n in notes)


def test_elo_progress():
    import pandas as pd
    s = pd.Series({'soldier': 1000.0, 'elite_round_2': 1050.0, 'elite_round_10': 1200.0, 'elite': 1210.0})
    assert elo_progress(s) == [{'round': 2, 'elo': 1050.0}, {'round': 10, 'elo': 1200.0}]


def test_pool_tournament_with_adaptive_and_elo(tmp_path):
    from tankml.evaluate import tournament
    from tankml.sim import Simulator
    tiny = (REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text()
    for name in ('mirror', 'elite', 'elite_round_1'):
        (tmp_path / f'{name}.json').write_text(tiny)
    pool, _ = checkpoint_pool(tmp_path)
    with Simulator() as sim:
        df = tournament(sim, pool, seeds=[1], seconds=5, models_dir=tmp_path)
    assert len(df) == len(pool) * (len(pool) - 1)
    elo = elo_from_tournament(df)
    assert set(elo.index) == set(pool) and elo['soldier'] == pytest.approx(1000.0) and elo.notna().all()


def _reference_bt(w, anchor_idx, prior_games, iters=2000, tol=1e-12):
    """Bisherige Schleifen-Implementierung als Referenz für die vektorisierte Fassung."""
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
            return new
        p = new
    return p


def test_vectorized_bradley_terry_matches_reference():
    from tankml.elo import _bradley_terry, _score_matrix
    rng = np.random.default_rng(3)
    names = list('ABCDEF')
    res = {}
    for i in range(6):
        for j in range(i + 1, 6):
            w_, l_ = rng.integers(0, 10, 2)
            res[(names[i], names[j])] = (int(w_), int(l_), int(rng.integers(0, 3)))
    names, w = _score_matrix(_table(res))
    assert np.allclose(_bradley_terry(w, 1, 1.0), _reference_bt(w, 1, 1.0), atol=1e-6, rtol=1e-6)
