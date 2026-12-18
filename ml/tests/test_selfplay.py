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
