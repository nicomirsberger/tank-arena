import json
import math

import numpy as np
import pandas as pd
import pytest

from tankml.augment import (FLIPS, augment_recordings, load_augmented, mirror_action, mirror_file,
                            mirror_keys, mirrored_owner_rows, mirrored_samples)
from tankml.io import load_recording
from tankml.prepare import build_dataset, feature_columns
from tankml.sim import Simulator

TOL = 2e-3  # aufgezeichnete Merkmale sind auf 4 Stellen gerundet


def test_mirror_action_swaps_turns_for_single_flips():
    # 9 = links+vor+Feuer (turn 1), 15 = rechts+vor+Feuer (turn 2)
    assert mirror_action(9, 'x') == 15
    assert mirror_action(15, 'y') == 9
    assert mirror_action(9, 'xy') == 9          # 180°-Drehung: Drehrichtung bleibt
    assert mirror_action(3, 'x') == 3           # ohne Drehen unverändert
    for a in range(18):
        for f in FLIPS:
            assert mirror_action(mirror_action(a, f), f) == a


def test_mirror_keys_swaps_left_and_right_bits():
    assert mirror_keys(1, 'x') == 2
    assert mirror_keys(2 | 4 | 16, 'y') == 1 | 4 | 16
    assert mirror_keys(1 | 2, 'x') == 1 | 2
    assert mirror_keys(1 | 8, 'xy') == 1 | 8


def _lines(path):
    return [json.loads(ln) for ln in open(path, encoding='utf-8') if ln.strip()]


def _close(a, b):
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_close(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(_close(x, y) for x, y in zip(a, b))
    if isinstance(a, float) or isinstance(b, float):
        return math.isclose(a, b, abs_tol=1e-9)
    return a == b


@pytest.mark.parametrize('flip', FLIPS)
def test_mirroring_twice_restores_the_recording(fixture_path, tmp_path, flip):
    once, twice = tmp_path / 'once.jsonl', tmp_path / 'twice.jsonl'
    mirror_file(fixture_path, once, flip)
    mirror_file(once, twice, flip)
    orig = _lines(fixture_path)
    back = _lines(twice)
    for o in back:
        if o['type'] == 'header':
            o.pop('mirror'), o.pop('mirrorOf')
    assert all(_close(a, b) for a, b in zip(orig, back))
    assert len(orig) == len(back)


def _mirrored(fixture_path, tmp_path, flip):
    with Simulator() as sim:
        [path] = augment_recordings([fixture_path], tmp_path, sim, flips=(flip,))
    orig = load_recording(fixture_path).samples.set_index(['t', 'tank'])
    mir = load_recording(path).samples.set_index(['t', 'tank'])
    return orig, mir.loc[orig.index]


@pytest.mark.parametrize('flip,sx,sy', [('x', -1, 1), ('y', 1, -1), ('xy', -1, -1)])
def test_features_are_recomputed_in_the_mirrored_world(fixture_path, tmp_path, flip, sx, sy):
    orig, mir = _mirrored(fixture_path, tmp_path, flip)
    assert np.allclose(mir['self_x'], sx * orig['self_x'], atol=TOL)
    assert np.allclose(mir['self_y'], sy * orig['self_y'], atol=TOL)
    assert np.allclose(mir['self_cos'], sx * orig['self_cos'], atol=TOL)
    assert np.allclose(mir['self_sin'], sy * orig['self_sin'], atol=TOL)
    assert np.allclose(mir['enemy0_dist'], orig['enemy0_dist'], atol=TOL)
    turn_sign = sx * sy  # Spiegelung kehrt links/rechts um, die 180°-Drehung nicht
    assert np.allclose(mir['enemy0_sin'], turn_sign * orig['enemy0_sin'], atol=TOL)
    # Strahl i zeigt nach der Spiegelung in Richtung von Strahl (8 - i) % 8; bei 180° bleibt er gleich.
    # Ein diagonaler Strahl, der exakt eine Wandecke streift, darf numerisch abweichen (≤ 1 % der Zeilen).
    for i in range(8):
        j = (8 - i) % 8 if turn_sign < 0 else i
        same = np.isclose(mir[f'ray{i}_dist'].to_numpy(), orig[f'ray{j}_dist'].to_numpy(), atol=TOL)
        assert same.mean() >= 0.99
    expected = [mirror_action(a, flip) for a in orig['action']]
    assert list(mir['action']) == expected


def test_load_augmented_keeps_the_source_match_id(fixture_path, tmp_path):
    with Simulator() as sim:
        paths = augment_recordings([fixture_path], tmp_path, sim)
    df = load_augmented(paths)
    assert set(df['match']) == {fixture_path.stem}
    assert len(df) == 3 * len(load_recording(fixture_path).samples)
    assert not list(tmp_path.glob('*.raw.jsonl'))


def test_mirrored_samples_uses_a_temp_dir(fixture_path):
    rec = load_recording(fixture_path)
    with Simulator() as sim:
        df = mirrored_samples([rec], sim, flips=('x',))
    assert len(df) == len(rec.samples)
    assert set(df['match']) == {fixture_path.stem}


def _pseudo(df):
    out = df.copy()
    out['match'] = 'm' + (out['t'] // 3).astype(int).astype(str)
    return out


def test_build_dataset_adds_mirrored_rows_only_to_training(fixture_path, tmp_path):
    rec = load_recording(fixture_path)
    owner = _pseudo(rec.samples)
    with Simulator() as sim:
        aug = mirrored_samples([rec], sim)
    aug = aug.assign(t=aug['t'])
    aug['match'] = 'm' + (aug['t'] // 3).astype(int).astype(str)
    plain = build_dataset(owner, seed=0)
    mixed = build_dataset(owner, df_aug=aug, seed=0)
    assert len(mixed.y_val) == len(plain.y_val)
    assert len(mixed.y_test) == len(plain.y_test)
    # jede der 3 Spiegelungen bringt so viele Zeilen wie das Original (Varianten werden beim Ausrichten getrennt)
    assert 3.8 * len(plain.y_train) <= len(mixed.y_train) <= 4 * len(plain.y_train)
    assert np.allclose(mixed.w_train, 1.0)


def test_mirrored_rows_carry_their_variant(fixture_path):
    rec = load_recording(fixture_path)
    with Simulator() as sim:
        df = mirrored_samples([rec], sim)
    assert sorted(df['variant'].unique()) == ['x', 'xy', 'y']
    assert 'variant' not in feature_columns(df)


def test_build_dataset_never_leaks_mirrored_test_matches(fixture_path):
    rec = load_recording(fixture_path)
    owner = _pseudo(rec.samples)
    aug = owner.copy()
    aug['self_x'] = 99.0   # Markierung: gespiegelte Zeilen
    ds = build_dataset(owner, df_aug=aug, seed=0)
    marked = (ds.X_train * ds.std + ds.mean)[:, ds.features.index('self_x')] > 50
    n_plain_train = len(build_dataset(owner, seed=0).y_train)
    assert marked.sum() == len(ds.y_train) - n_plain_train   # genau die Trainings-Partien gespiegelt
    assert not ((ds.X_val * ds.std + ds.mean)[:, ds.features.index('self_x')] > 50).any()
    assert not ((ds.X_test * ds.std + ds.mean)[:, ds.features.index('self_x')] > 50).any()


def test_mirrored_owner_rows_picks_the_owner_by_match_and_tank(fixture_path):
    rec = load_recording(fixture_path)
    owner_df = rec.samples[rec.samples['tank'] == 1].copy()
    owner_df[['name', 'kind', 'level']] = ['Nico', 'human', None]   # wie im Demo-Modus nur im Speicher umbenannt
    with Simulator() as sim:
        aug = mirrored_owner_rows([rec], owner_df, sim)
    assert len(aug) == 3 * len(owner_df)
    assert set(aug['tank']) == {1}
    assert set(aug['name']) == {'Nico'} and set(aug['kind']) == {'human'}
    assert set(aug['match']) == {fixture_path.stem}


def test_mirrored_owner_rows_without_owner_matches_is_empty(fixture_path):
    rec = load_recording(fixture_path)
    owner_df = rec.samples.iloc[:0]
    with Simulator() as sim:
        assert mirrored_owner_rows([rec], owner_df, sim).empty
