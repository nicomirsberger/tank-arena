"""Kreuzvalidierung nach Partie, Grid-Search und Lernkurve (Fixture-Partien, kleine Netze)."""
import json
import shutil

import numpy as np
import pytest

from helpers import make_owner_recordings
from tankml.config import REPO_ROOT
from tankml.cv import cross_validate, grid_search, learning_curve, summarize
from tankml.io import load_all
from tankml.prepare import clean, select_owner

FIXTURE = REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl'
OWNER = 'Tester'
FAST = {'hidden': (8,), 'max_iter': 30}


def write_recordings(d, n=7, tiny=True):
    """`n` Kopien der Fixture (= `n` Partien) plus eine Partie mit nur 5 auswertbaren Zeilen; Panzer 2 = Besitzer."""
    d.mkdir(parents=True, exist_ok=True)
    for i in range(n):
        shutil.copy(FIXTURE, d / f'm{i}.jsonl')
    if tiny:
        lines = FIXTURE.read_text(encoding='utf-8').splitlines()
        keep, samples = [lines[0]], 0
        for line in lines[1:]:
            obj = json.loads(line)
            if obj.get('type') == 'sample' and obj['tank'] == 2 and obj['t'] > 2.15 and samples < 6:   # nach Spawnschutz
                keep.append(line)
                samples += 1
        (d / 'tiny.jsonl').write_text('\n'.join(keep) + '\n', encoding='utf-8')
    make_owner_recordings(d, OWNER, tank_id=2)
    return d


@pytest.fixture(scope='module')
def owner_df(tmp_path_factory):
    d = write_recordings(tmp_path_factory.mktemp('cv') / 'rec')
    _, df = load_all(d)
    return select_owner(df, OWNER)


def test_fixture_has_tiny_match(owner_df):
    sizes = clean(owner_df).groupby('match').size()
    assert sizes['tiny'] == 5 and (sizes.drop('tiny') >= 50).all() and len(sizes) == 8


def test_small_matches_never_test(owner_df):
    df = cross_validate(owner_df, params=FAST, k=3)
    assert len(df) == 3
    assert all('tiny' not in ms for ms in df['test_matches'])
    assert (df['n_train'] + df['n_test'] == 7 * 178 + 5).all()   # die kleine Partie lernt immer mit
    assert np.isfinite(df[['accuracy', 'macro_f1', 'log_loss', 'fire_f1']].to_numpy()).all()


def test_folds_disjoint_and_cover(owner_df):
    df = cross_validate(owner_df, params=FAST, k=3)
    sets = [set(ms) for ms in df['test_matches']]
    assert set().union(*sets) == {f'm{i}' for i in range(7)}
    assert sum(len(s) for s in sets) == 7
    assert df['n_test'].sum() == 7 * 178


def test_k_capped_by_matches(owner_df):
    df = cross_validate(owner_df, params=FAST, k=20)
    assert len(df) == 7


def test_too_few_test_matches(owner_df):
    with pytest.raises(ValueError, match='Partien'):
        cross_validate(owner_df, params=FAST, min_rows=10_000)


def test_summary_has_mean_std(owner_df):
    s = summarize(cross_validate(owner_df, params=FAST, k=2))
    mean, std = s['macro_f1']
    assert isinstance(s['macro_f1'], tuple) and np.isfinite(mean) and np.isfinite(std)
    assert 'fold' not in s and 'n_test' not in s


def test_grid_search_sorted(owner_df):
    res = grid_search(owner_df, None, {'alpha': [0.3, 3.0], 'hidden': [(4,)]}, params={'max_iter': 20}, k=2)
    assert len(res) == 2 and list(res['macro_f1_mean']) == sorted(res['macro_f1_mean'], reverse=True)
    assert {'params', 'macro_f1_mean', 'macro_f1_std', 'accuracy_mean'} <= set(res.columns)
    assert {p['alpha'] for p in res['params']} == {0.3, 3.0}


def test_learning_curve_monotone_rows(owner_df):
    lc = learning_curve(owner_df, fractions=(0.25, 0.5, 1.0), repeats=2, params=FAST, k=2)
    assert list(lc['fraction']) == [0.25, 0.5, 1.0]
    assert lc['n_rows'].is_monotonic_increasing and lc['n_rows'].iloc[0] < lc['n_rows'].iloc[-1]
    assert lc['n_matches'].is_monotonic_increasing
    assert np.isfinite(lc[['macro_f1_mean', 'macro_f1_std', 'accuracy_mean']].to_numpy()).all()
