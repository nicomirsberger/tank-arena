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


def test_benchmark_is_deterministic(tiny_mirror):
    from tankml.selfplay import benchmark
    from tankml.sim import SimulatorPool
    with SimulatorPool(2) as pool:
        a = benchmark(tiny_mirror, tiny_mirror, pool, games=4, seconds=10)
        b = benchmark(tiny_mirror, tiny_mirror, pool, games=4, seconds=10)
    assert a == b and set(a) == {'vsSoldier', 'vsMirror', 'kd', 'shotsPerMatch', 'distPerMatch', 'score'}
    assert a['distPerMatch'] >= 0
    assert a['score'] == pytest.approx((a['vsSoldier'] + a['vsMirror']) / 2)
    assert 0 <= a['vsSoldier'] <= 1 and 0 <= a['vsMirror'] <= 1


def test_accept_rules():
    from tankml.selfplay import accept
    cur = {'score': 0.3, 'shotsPerMatch': 10}
    assert accept({'score': 0.3, 'shotsPerMatch': 10}, cur, owner_spm=10)
    assert not accept({'score': 0.29, 'shotsPerMatch': 10}, cur, owner_spm=10)
    assert not accept({'score': 0.9, 'shotsPerMatch': 31}, cur, owner_spm=10)   # > 3x (60-s-Partie)
    assert not accept({'score': 0.9, 'shotsPerMatch': 4.9}, cur, owner_spm=10)  # < 0,5x
    assert accept({'score': 0.9, 'shotsPerMatch': 5}, cur, owner_spm=20, seconds=30)


def test_accept_rejects_bot_that_barely_drives():
    # Der alte Evolutions-Elite stand nur und schoss: so ein Kandidat darf nie übernommen werden
    from tankml.selfplay import accept
    cur = {'score': 0.3, 'shotsPerMatch': 10}
    good = {'score': 0.9, 'shotsPerMatch': 10, 'distPerMatch': 3000}
    assert accept(good, cur, owner_spm=10, min_dist=1500)
    assert not accept({**good, 'distPerMatch': 1499}, cur, owner_spm=10, min_dist=1500)


def test_owner_shots_per_minute(tmp_path):
    from tankml.io import load_recording
    from tankml.selfplay import owner_shots_per_minute
    from tankml.config import REPO_ROOT
    rec = load_recording(REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl')
    s = rec.samples
    tank = int(s[s['name'] == 'Bot Soldat 2']['tank'].iloc[0])
    shots = sum(1 for n, d in zip(rec.events['name'], rec.events['data']) if n == 'shot' and d['tank'] == tank)
    minutes = (s[s['tank'] == tank]['t'].max() - s[s['tank'] == tank]['t'].min()) / 60
    assert owner_shots_per_minute([rec], 'Bot Soldat 2', kinds=None) == pytest.approx(shots / minutes)
    assert owner_shots_per_minute([rec], 'Niemand', kinds=None) == 0.0


def test_shots_per_minute_all_players_is_per_player_average():
    from tankml.io import load_recording
    from tankml.selfplay import owner_shots_per_minute
    from tankml.config import REPO_ROOT
    rec = load_recording(REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl')
    s = rec.samples
    names = sorted(s['name'].unique())
    shots = sum(1 for n, d in zip(rec.events['name'], rec.events['data'])
                if n == 'shot' and d['tank'] in set(s['tank']))
    minutes = sum((g['t'].max() - g['t'].min()) / 60 for _, g in s.groupby('tank'))
    assert len(names) > 1
    assert owner_shots_per_minute([rec], None, kinds=None) == pytest.approx(shots / minutes)


def test_improve_two_rounds_history_and_callback(tiny_mirror, owner_frames):
    from tankml.selfplay import improve
    from tankml.sim import SimulatorPool
    seen = []
    with SimulatorPool(2) as pool:
        best, hist = improve(tiny_mirror, *owner_frames, pool, owner_spm=10, rounds=2, matches=4,
                             seconds=10, bench=4, on_round=lambda r, m, row: seen.append(r))
    assert [h['round'] for h in hist] == [0, 1, 2] and seen == [0, 1, 2]
    assert hist[0]['accepted'] is True
    assert set(hist[1]) == {'round', 'vsSoldier', 'vsMirror', 'kd', 'shotsPerMatch', 'distPerMatch', 'accepted'}
    assert best['features'] and best['meta']['name'] in ('elite', tiny_mirror['meta'].get('name'))


def test_improve_skips_round_without_rows(tiny_mirror, owner_frames, monkeypatch):
    import tankml.selfplay as sp
    from tankml.sim import SimulatorPool
    monkeypatch.setattr(sp, 'play_round', lambda *a, **k: pd.DataFrame())
    with SimulatorPool(1) as pool:
        best, hist = sp.improve(tiny_mirror, *owner_frames, pool, owner_spm=10, rounds=1, matches=1,
                                seconds=5, bench=2)
    assert hist[1]['accepted'] is False and best == tiny_mirror


def test_improve_rejects_worse_candidate(tiny_mirror, owner_frames, monkeypatch):
    """Gate: Ein Kandidat mit schlechterer Punktzahl wird verworfen, das Startmodell bleibt."""
    import tankml.selfplay as sp
    from tankml.sim import SimulatorPool
    scores = iter([{'vsSoldier': 0.5, 'vsMirror': 0.5, 'kd': 1, 'shotsPerMatch': 10, 'score': 0.5},
                   {'vsSoldier': 0.1, 'vsMirror': 0.1, 'kd': 1, 'shotsPerMatch': 10, 'score': 0.1}])
    monkeypatch.setattr(sp, 'benchmark', lambda *a, **k: next(scores))
    with SimulatorPool(1) as pool:
        best, hist = sp.improve(tiny_mirror, *owner_frames, pool, owner_spm=10, rounds=1, matches=2,
                                seconds=10, bench=2)
    assert hist[1]['accepted'] is False and best == tiny_mirror


def test_selfplay_seeds_never_hit_benchmark_seeds():
    import tankml.selfplay as sp
    from tankml.selfplay import selfplay_seed
    bench = {sp.BENCH_SEED0 + i for i in range(sp.BENCH)}
    used = [selfplay_seed(s, r, i) for s in (0, 1, 5) for r in range(1, 21) for i in range(sp.MATCHES)]
    assert not bench & set(used)
    assert len(used) == len(set(used))
    with pytest.raises(ValueError):
        selfplay_seed(0, 1, 1000)


def test_improve_marks_round_without_rows(tiny_mirror, owner_frames, monkeypatch):
    import tankml.selfplay as sp
    from tankml.sim import Simulator
    owner_df, aug_df = owner_frames
    monkeypatch.setattr(sp, 'play_round', lambda *a, **k: pd.DataFrame())
    with Simulator() as sim:
        _, hist = sp.improve(tiny_mirror, owner_df, aug_df, sim, 10.0, rounds=1, matches=2, seconds=5, bench=2)
    assert hist[1]['accepted'] is False and 'Selbstspiel' in hist[1]['note']
    assert 'note' not in hist[0]


def test_improve_trains_candidates_without_class_weights(tiny_mirror, owner_frames, monkeypatch):
    """Klassengewichte im Selbstspiel verstärken das Feuern doppelt (Kandidaten schossen ~60-mal je Partie,
    über dem erlaubten Band). Kandidaten werden deshalb mit SELFPLAY_PARAMS['class_weight_power'] (0) trainiert."""
    import tankml.selfplay as sp
    from tankml.config import SELFPLAY_PARAMS
    from tankml.sim import SimulatorPool
    seen = []
    real = sp.train_mlp
    monkeypatch.setattr(sp, 'train_mlp', lambda ds, **kw: seen.append(kw.get('params')) or real(ds, **kw))
    monkeypatch.setattr(sp, 'benchmark', lambda *a, **k: {'vsSoldier': 0.5, 'vsMirror': 0.5, 'kd': 1,
                                                          'shotsPerMatch': 10, 'score': 0.5})
    with SimulatorPool(1) as pool:
        sp.improve(tiny_mirror, *owner_frames, pool, owner_spm=10, rounds=1, matches=2, seconds=10, bench=2)
    assert SELFPLAY_PARAMS['class_weight_power'] == 0.0
    assert seen and all(p and p['class_weight_power'] == 0.0 for p in seen)


def test_improve_uses_its_seed_for_the_split(tiny_mirror, owner_frames, monkeypatch):
    """Der Split im Selbstspiel folgt dem übergebenen Seed (wie train_mirror --seed), nicht einer festen 0."""
    import tankml.selfplay as sp
    from tankml.sim import SimulatorPool
    seeds = []
    real = sp.build_dataset
    monkeypatch.setattr(sp, 'build_dataset', lambda *a, **kw: seeds.append(kw.get('seed')) or real(*a, **kw))
    monkeypatch.setattr(sp, 'benchmark', lambda *a, **k: {'vsSoldier': 0.5, 'vsMirror': 0.5, 'kd': 1,
                                                          'shotsPerMatch': 10, 'score': 0.5})
    with SimulatorPool(1) as pool:
        sp.improve(tiny_mirror, *owner_frames, pool, owner_spm=10, rounds=1, matches=2, seconds=10, bench=2, seed=7)
    assert seeds and set(seeds) == {7}
