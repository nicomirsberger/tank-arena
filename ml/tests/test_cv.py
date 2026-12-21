"""Kreuzvalidierung nach Partie, Grid-Search und Lernkurve (Fixture-Partien, kleine Netze)."""
import numpy as np
import pandas as pd
import pytest

from helpers import OWNER as _OWNER, write_recordings
from tankml.config import REPO_ROOT
from tankml.io import load_recording
from tankml.cv import cross_validate, grid_search, learning_curve, summarize
from tankml.io import load_all
from tankml.prepare import clean, select_owner

OWNER = _OWNER
FAST = {'hidden': (8,), 'max_iter': 30}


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


def test_augmentation_only_from_training_matches():
    """Verschiedene Partien (Fixture zeitlich zerteilt); Partie i hat (i+1) Spiegel-Varianten. n_train muss genau
    die Trainingszeilen plus deren Spiegelungen zählen – nie Spiegelungen der Testpartien."""
    d = load_recording(REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl').samples.copy()
    d = d[d['tank'] == 2].copy()
    d['match'] = 'p' + (d['t'] // 3).astype(int).astype(str)
    order = sorted(d['match'].unique())
    aug = pd.concat([d[d['match'] == m].assign(variant=f'v{j}') for i, m in enumerate(order) for j in range(i + 1)],
                    ignore_index=True)
    sizes = clean(d).groupby('match').size()
    copies = {m: i + 1 for i, m in enumerate(order)}
    aug_sizes = clean(aug).groupby('match').size()
    assert all(aug_sizes[m] == copies[m] * sizes[m] for m in order)
    res = cross_validate(d, df_aug=aug, params=FAST, k=3, min_rows=10)
    for _, row in res.iterrows():
        train_m = [m for m in sizes.index if m not in row['test_matches']]
        assert row['n_train'] == sum(sizes[m] * (1 + copies[m]) for m in train_m)
        assert row['n_test'] == sum(sizes[m] for m in row['test_matches'])
