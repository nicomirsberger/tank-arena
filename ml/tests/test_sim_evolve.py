import json

import numpy as np
import pytest

from tankml.config import REPO_ROOT
from tankml.evolve import evolve, flatten, unflatten
from tankml.sim import Simulator, SimulatorPool

ROOKIE = {'policy': 'rules', 'level': 'rookie'}


@pytest.fixture(scope='module')
def tiny():
    return json.loads((REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text())


def test_flatten_roundtrip(tiny):
    back = unflatten(tiny, flatten(tiny))
    for a, b in zip(tiny['layers'], back['layers']):
        assert np.abs(np.array(a['W']) - np.array(b['W'])).max() < 1e-12
        assert np.abs(np.array(a['b']) - np.array(b['b'])).max() < 1e-12
        assert a['activation'] == b['activation']
    assert back['features'] == tiny['features']


def test_match_two_rookies():
    with Simulator() as sim:
        res = sim.match([ROOKIE, ROOKIE], seed=3, seconds=5)
    assert len(res['result']['bots']) == 2
    assert all('kills' in b and 'deaths' in b for b in res['result']['bots'])


def test_bad_command_raises():
    with Simulator() as sim:
        with pytest.raises(RuntimeError):
            sim.match([{'policy': 'rules', 'level': 'nope'}], seed=1, seconds=5)


def test_dead_runner_raises():
    sim = Simulator()
    sim._proc.kill()
    sim._proc.wait()
    with pytest.raises(RuntimeError):
        sim.match([ROOKIE, ROOKIE], seed=1, seconds=5)
    sim.close()


def test_pool_keeps_order():
    jobs = [{'bots': [ROOKIE, ROOKIE], 'seed': s, 'seconds': 3} for s in (1, 2, 3)]
    with SimulatorPool(2) as pool:
        got = pool.map(jobs)
    with Simulator() as sim:
        want = sim.map(jobs)
    assert got == want


def test_evolve_two_generations(tiny):
    seen = []
    with SimulatorPool(2) as pool:
        best, hist = evolve(tiny, pool, generations=2, population=4, seconds=10, seeds_per_eval=1,
                            rng_seed=0, on_generation=lambda g, m, s: seen.append(g))
    assert len(hist) == 2 and seen == [1, 2]
    assert set(hist[0]) == {'gen', 'best', 'mean', 'std'}
    assert best['format'] == 'tank-mlp'


def test_evolve_deterministic(tiny):
    def run():
        with Simulator() as sim:
            return evolve(tiny, sim, generations=1, population=2, seconds=5, seeds_per_eval=1, rng_seed=7)
    (m1, h1), (m2, h2) = run(), run()
    assert h1 == h2 and m1['layers'] == m2['layers']
