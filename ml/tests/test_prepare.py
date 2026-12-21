import numpy as np
import pandas as pd
import pytest

from tankml.config import OWNER_NAME
from tankml.io import load_recording
from tankml.prepare import (bot_rows, build_dataset, check_same_features, class_weights, clean, fit_scaler,
                            select_features, select_owner, split_by_match)


@pytest.fixture
def df(fixture_path):
    d = load_recording(fixture_path).samples.copy()
    d['match'] = 'm' + (d['t'] // 3).astype(int).astype(str)  # künstliche Partien
    return d


def test_select_owner_missing_raises_german_error(df):
    # Voreinstellung ist config.OWNER_NAME (vom Besitzer gesetzt); im Fixture spielen nur Bots
    with pytest.raises(ValueError, match=f"Keine Daten für Spieler '{OWNER_NAME}'.*Bot Rookie 1"):
        select_owner(df)


def test_select_owner_name_decides_and_bots_opt_in(df):
    assert set(select_owner(df, 'Bot Rookie 1', kinds=None)['name']) == {'Bot Rookie 1'}
    with pytest.raises(ValueError):
        select_owner(df, 'Bot Rookie 1')  # kind 'bot' ist standardmäßig ausgeschlossen


def test_select_owner_none_takes_all_humans(df):
    d = df.copy()
    tanks = sorted(d['tank'].unique())
    d.loc[d['tank'] == tanks[0], 'kind'] = 'human'
    d.loc[d['tank'] == tanks[1], 'kind'] = 'human'
    rows = select_owner(d, None)
    assert set(rows['tank']) == {tanks[0], tanks[1]} and (rows['kind'] == 'human').all()
    with pytest.raises(ValueError, match='Keine Aufzeichnungen von Menschen'):
        select_owner(df, None)   # im Fixture spielen nur Bots


def test_clean_drops_protected_and_long_idle(df):
    out = clean(df)
    assert (out['self_protected'] < 0.5).all() and len(out) < len(df)
    d = df[df['tank'] == 1].copy()
    d['self_protected'] = 0.0
    d['action'] = 0
    d['t'] = [i * 0.1 for i in range(len(d))]
    d['match'] = 'x'
    kept = clean(d)
    assert 0 < len(kept) < len(d) and kept['t'].max() - kept['t'].min() < 0.6


def test_select_features_drops_constants(df):
    df = df.assign(const_feature=1.0)
    feats = select_features(df, ['self_x', 'self_y', 'const_feature'])
    assert 'const_feature' not in feats and 'self_x' in feats


def test_split_by_match_disjoint(df):
    parts = split_by_match(df, seed=1)
    ids = [set(p['match']) for p in parts]
    assert ids[0].isdisjoint(ids[1]) and ids[0].isdisjoint(ids[2]) and ids[1].isdisjoint(ids[2])
    assert all(len(i) for i in ids)


def test_split_needs_three_matches(df):
    with pytest.raises(ValueError, match='mindestens 3 Partien'):
        split_by_match(df.assign(match='a'))


def test_scaler_and_class_weights(df):
    feats = select_features(df)
    mean, std = fit_scaler(df, feats)
    assert (std > 0).all() and len(mean) == len(feats)
    w = class_weights([0, 0, 0, 1])
    assert w[1] > w[0]


def test_build_dataset_bots_only_in_train(df):
    owner = select_owner(df, 'Bot Rookie 1', kinds=None)
    other = df[df['name'] != 'Bot Rookie 1']
    ds = build_dataset(owner, other, bot_weight=0.3)
    assert ds.X_train.shape[1] == len(ds.features) == len(ds.mean)
    assert 0.3 in set(ds.w_train.round(6))


def test_mismatched_feature_lists_raise(fixture_path):
    a, b = load_recording(fixture_path), load_recording(fixture_path)
    b.header = dict(b.header, featureNames=b.header['featureNames'][:-1])
    with pytest.raises(ValueError, match='unterschiedliche Merkmalslisten'):
        check_same_features([a, b])


def test_bot_rows_only_soldier_bots_by_default(df):
    human = df[df['name'] == 'Bot Rookie 1'].assign(name='Ich', kind='human', level=None)
    data = pd.concat([df, human], ignore_index=True)
    rows = bot_rows(data)
    assert len(rows) and set(rows['level']) == {'soldier'} and set(rows['kind']) == {'bot'}
    both = bot_rows(data, levels=('rookie', 'soldier'))
    assert set(both['level']) == {'rookie', 'soldier'}
    assert 'Ich' not in set(both['name'])


def test_build_dataset_needs_three_action_classes(df):
    owner = select_owner(df, 'Bot Rookie 1', kinds=None).copy()
    owner['action'] = np.where(np.arange(len(owner)) % 2 == 0, 2, 3)   # nur zwei Aktionen
    with pytest.raises(ValueError, match='mindestens 3 verschiedene Aktionen'):
        build_dataset(owner, seed=0)


def test_align_to_decision_pairs_action_with_previous_state():
    from tankml.prepare import align_to_decision
    d = pd.DataFrame({
        'match': ['a'] * 5 + ['b'], 't': [0.1, 0.2, 0.3, 0.6, 0.7, 0.2], 'tank': [1] * 6,
        'name': 'N', 'kind': 'human', 'level': None, 'action': [0, 1, 2, 3, 4, 5], 'keys': 0,
        'feat_a': [10.0, 20.0, 30.0, 60.0, 70.0, 99.0], 'prev_fire': [0.0, 0.0, 1.0, 0.0, 1.0, 0.0],
    })
    out = align_to_decision(d).sort_values(['match', 't']).reset_index(drop=True)
    # Lücke (0.3 -> 0.6, z. B. tot) und erste Zeile je Partie/Panzer entfallen
    assert out['t'].tolist() == [0.2, 0.3, 0.7]
    assert out['action'].tolist() == [1, 2, 4]
    assert out['feat_a'].tolist() == [10.0, 20.0, 60.0]       # Zustand 0,1 s vorher
    assert out['prev_fire'].tolist() == [0.0, 1.0, 1.0]       # vorige Tasten bleiben (gehören schon zur Entscheidung)


def test_clean_removes_shot_leak(df):
    """Ohne Ausrichtung zeigt jede Feuer-Zeile schon „Waffe lädt nach“ – danach nicht mehr."""
    raw_fire = df[df['action'] % 2 == 1]
    assert raw_fire['self_cooldown_ready'].mean() < 0.1
    fire = clean(df)
    fire = fire[fire['action'] % 2 == 1]
    assert len(fire) and fire['self_cooldown_ready'].mean() > 0.5


def test_build_dataset_weighted_rows_train_only_with_share(df):
    extra = df.copy()
    extra['match'] = 'sp_' + extra['match']
    extra['weight'] = 2.0
    ds = build_dataset(df, seed=0, df_weighted=extra, weighted_share=0.5)
    plain = build_dataset(df, seed=0)
    assert len(ds.y_val) == len(plain.y_val) and len(ds.y_test) == len(plain.y_test)
    n_extra = len(ds.y_train) - len(plain.y_train)
    assert n_extra > 0
    assert ds.w_train[-n_extra:].sum() == pytest.approx(0.5 * ds.w_train.sum())
    assert 'weight' not in ds.features


def test_build_dataset_weighted_rows_keep_relative_weights(df):
    extra = df.copy()
    extra['match'] = 'sp_' + extra['match']
    extra['weight'] = np.where(np.arange(len(extra)) % 2 == 0, 1.0, 3.0)
    ds = build_dataset(df, seed=0, df_weighted=extra)           # ohne Anteil: Gewichte unverändert
    plain = build_dataset(df, seed=0)
    tail = ds.w_train[len(plain.y_train):]
    assert set(np.round(tail, 6)) <= {1.0, 3.0}
