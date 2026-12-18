"""Elite: Lernen aus Selbstspiel (gewichtetes Nachahmungslernen)."""
import numpy as np
import pandas as pd
import pytest

from tankml.selfplay import credit, learner_events, round_weights


def test_credit_kill_before_and_window():
    t = np.array([0.0, 2.0, 2.9, 3.0, 3.5])
    G = credit(t, [(3.0, +1.0)])
    assert G[0] == pytest.approx(0.5 ** 3.0)          # 3 s vorher, gerade noch im Fenster (t_e <= t+3)
    assert G[1] == pytest.approx(0.5)                 # 1 s vorher
    assert G[3] == 0 and G[4] == 0                    # Ereignis nicht echt danach


def test_credit_death_negative_and_sums():
    G = credit(np.array([0.0]), [(1.0, +1.0), (2.0, -1.0)])
    assert G[0] == pytest.approx(0.5 - 0.25)


def test_learner_events_only_own():
    ev = pd.DataFrame({'t': [1, 2, 3, 4], 'name': ['kill', 'kill', 'kill', 'shot'],
                       'data': [{'victim': 2, 'killer': 1}, {'victim': 1, 'killer': 2},
                                {'victim': 1, 'killer': 1}, {'tank': 1}]})
    assert learner_events(ev, 1) == [(1, 1.0), (2, -1.0), (3, -1.0)]
    assert learner_events(ev, 3) == []


def test_round_weights_zero_advantage_and_clip():
    assert np.array_equal(round_weights(np.zeros(5)), np.ones(5))
    w = round_weights(np.array([0.0, 0.0, 10.0, -10.0]))
    assert np.all(np.isfinite(w)) and w.max() == 20.0 and w.min() >= 0


def test_play_round_rows_ids_and_weights(tiny_mirror):
    from tankml.selfplay import play_round
    from tankml.sim import SimulatorPool
    with SimulatorPool(2) as pool:
        rows = play_round(tiny_mirror, tiny_mirror, pool, round_no=3, matches=4, seconds=20, seed=1)
    assert len(rows) and rows['match'].str.startswith('sp_r3_').all()
    assert np.isfinite(rows['weight']).all() and (rows['weight'] >= 0).all()
    assert set(rows['tank']) <= {1} and rows['name'].nunique() == 1     # nur der Lernende (Bot 0)


def test_play_round_without_usable_rows_returns_empty(tiny_mirror):
    from tankml.selfplay import play_round
    from tankml.sim import SimulatorPool
    with SimulatorPool(1) as pool:
        rows = play_round(tiny_mirror, tiny_mirror, pool, round_no=1, matches=1, seconds=0.5, seed=1)
    assert rows.empty


def test_opponent_pool_rotation(tiny_mirror):
    from tankml.selfplay import opponent_pool
    pool = opponent_pool(tiny_mirror, {'x': 1})
    assert [p.get('level') for p in pool[:2]] == ['rookie', 'soldier']
    assert pool[2]['model'] is tiny_mirror and pool[3]['model'] == {'x': 1}
    assert not any(p.get('greedy') for p in pool)
