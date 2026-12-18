import json

import numpy as np
import pytest

from tankml.config import REPO_ROOT
import tankml.evolve as evolve_mod
from tankml.evolve import _fitnesses, evolve, fitness, flatten, unflatten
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


def test_fitness_matches_batch_scoring(tiny):
    with Simulator() as sim:
        f = fitness(tiny, sim, [ROOKIE], [1, 2], seconds=5)
        g = _fitnesses([tiny], sim, [ROOKIE], [1, 2], 5)[0]
    assert isinstance(f, float) and f == g
    with pytest.raises(ValueError):
        fitness(tiny, None, [], [1])


@pytest.mark.parametrize('cand_wins', [True, False])
def test_candidate_replaces_incumbent_only_if_it_wins_recheck(tiny, monkeypatch, cand_wins):
    calls = []

    def fake(models, sim, opponents, seeds, seconds):
        calls.append(len(models))
        if len(models) == 2:  # Nachprüfung: [Kandidat, Amtsinhaber]
            return [5.0, 1.0] if cand_wins else [1.0, 5.0]
        return [float(i) for i in range(len(models))]  # letzter Kandidat gewinnt die Runde

    monkeypatch.setattr(evolve_mod, '_fitnesses', fake)
    best, hist = evolve(tiny, None, generations=1, population=3, sigma=0.5, seeds_per_eval=1, rng_seed=0)
    assert calls == [3, 2]
    changed = flatten(best).tolist() != flatten(tiny).tolist()
    assert changed == cand_wins
    assert best['meta']['fitness'] == 5.0


def test_train_elite_script_writes_outputs(tmp_path):
    import csv
    import importlib.util
    spec = importlib.util.spec_from_file_location('train_elite', REPO_ROOT / 'ml' / 'scripts' / 'train_elite.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    rc = mod.main(['--start', str(REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json'), '--out-dir', str(tmp_path),
                   '--generations', '2', '--population', '2', '--seeds', '1', '--seconds', '5', '--workers', '1'])
    assert rc == 0
    assert json.loads((tmp_path / 'elite.json').read_text())['format'] == 'tank-mlp'
    assert (tmp_path / 'elite_gen_1.json').exists() and (tmp_path / 'elite_gen_2.json').exists()
    assert len(json.loads((tmp_path / 'elite_history.json').read_text())) == 2
    with open(tmp_path / 'elite_history.csv', newline='') as f:
        assert len(list(csv.DictReader(f))) == 2


def test_train_elite_missing_start_model(tmp_path, capsys):
    import importlib.util
    spec = importlib.util.spec_from_file_location('train_elite', REPO_ROOT / 'ml' / 'scripts' / 'train_elite.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.main(['--start', str(tmp_path / 'nope.json'), '--out-dir', str(tmp_path / 'o')]) == 1
    assert 'Fehler' in capsys.readouterr().err


def _load_train_elite():
    import importlib.util
    spec = importlib.util.spec_from_file_location('train_elite', REPO_ROOT / 'ml' / 'scripts' / 'train_elite.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_train_elite_backs_up_existing_elite(tmp_path, capsys):
    mod = _load_train_elite()
    (tmp_path / 'elite.json').write_text('{"alt": true}', encoding='utf-8')
    rc = mod.main(['--start', str(REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json'), '--out-dir', str(tmp_path),
                   '--generations', '1', '--population', '2', '--seeds', '1', '--seconds', '5', '--workers', '1'])
    assert rc == 0
    backups = list(tmp_path.glob('elite_backup_*.json'))
    assert len(backups) == 1 and json.loads(backups[0].read_text()) == {'alt': True}
    assert json.loads((tmp_path / 'elite.json').read_text())['format'] == 'tank-mlp'
    assert 'Sicherung' in capsys.readouterr().out


def test_train_elite_keyboard_interrupt_saves_best_so_far(tmp_path, monkeypatch, capsys):
    mod = _load_train_elite()
    marker = {'format': 'tank-mlp', 'meta': {'gen': 1}}

    def fake_evolve(mirror, pool, on_generation=None, **kw):
        on_generation(1, marker, {'gen': 1, 'best': 1.0, 'mean': 0.5, 'std': 0.1})
        raise KeyboardInterrupt

    monkeypatch.setattr(mod, 'evolve', fake_evolve)
    rc = mod.main(['--start', str(REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json'), '--out-dir', str(tmp_path),
                   '--workers', '1'])
    assert rc == 130
    assert json.loads((tmp_path / 'elite.json').read_text()) == marker
    assert 'abgebrochen' in capsys.readouterr().out


def test_train_elite_interrupt_before_first_generation_writes_nothing(tmp_path, monkeypatch, capsys):
    mod = _load_train_elite()

    def fake_evolve(*a, **kw):
        raise KeyboardInterrupt

    monkeypatch.setattr(mod, 'evolve', fake_evolve)
    assert mod.main(['--start', str(REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json'), '--out-dir', str(tmp_path),
                     '--workers', '1']) == 130
    assert not (tmp_path / 'elite.json').exists()
    assert 'abgebrochen' in capsys.readouterr().out


def test_pool_runs_record_jobs(tmp_path):
    from pathlib import Path
    jobs = [{'bots': [ROOKIE, ROOKIE], 'seed': s, 'seconds': 5, 'out': str(tmp_path / f'{s}.jsonl')} for s in (1, 2, 3)]
    with SimulatorPool(2) as pool:
        res = pool.map(jobs)
    assert [r['file'] for r in res] == [j['out'] for j in jobs]
    assert all(Path(j['out']).is_file() for j in jobs)
