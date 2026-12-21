"""Showcase-Replays: record_showcase.py schreibt eine abspielbare Aufnahme (Task D1)."""
import importlib.util
import json

from tankml.config import REPO_ROOT


def _load_script():
    spec = importlib.util.spec_from_file_location('record_showcase', REPO_ROOT / 'ml' / 'scripts' / 'record_showcase.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _lines(path):
    return [json.loads(x) for x in path.read_text(encoding='utf-8').splitlines() if x.strip()]


def test_showcase_levels_write_replay(tmp_path):
    mod = _load_script()
    assert mod.main(['--a', 'rookie', '--b', 'soldier', '--seed', '1', '--seconds', '10', '--out-dir', str(tmp_path)]) == 0
    out = tmp_path / 'rookie_vs_soldier_1.jsonl'
    rows = _lines(out)
    assert rows[0]['type'] == 'header'
    assert [p['level'] for p in rows[0]['players']] == ['rookie', 'soldier']
    snaps = [r for r in rows if r['type'] == 'snap']
    assert snaps and 9 <= snaps[-1]['t'] <= 10.01
    assert rows[-1]['type'] == 'result'


def test_showcase_model_path_and_errors(tmp_path, capsys):
    mod = _load_script()
    model = REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json'
    assert mod.main(['--a', str(model), '--b', 'rookie', '--seed', '3', '--seconds', '5', '--out-dir', str(tmp_path)]) == 0
    assert (tmp_path / 'mlp_tiny_vs_rookie_3.jsonl').exists()
    assert mod.main(['--a', 'gibtsnicht', '--b', 'rookie', '--out-dir', str(tmp_path)]) == 2
    assert 'gibtsnicht' in capsys.readouterr().err


def test_showcase_models_dir_reaches_simulator(tmp_path, monkeypatch):
    """--models-dir wird an sim.record weitergegeben (Stufen mirror/elite/adaptive laden von dort)."""
    mod = _load_script()
    seen = {}

    def fake_record(self, bots, seed, out, seconds=120, mode='ffa', models_dir=None, map_style=None):
        seen['models_dir'] = models_dir
        return {'result': {'bots': []}}

    monkeypatch.setattr(mod.Simulator, 'record', fake_record)
    models = tmp_path / 'm'
    models.mkdir()
    assert mod.main(['--a', 'mirror', '--b', 'rookie', '--seconds', '1', '--out-dir', str(tmp_path),
                     '--models-dir', str(models)]) == 0
    assert seen['models_dir'] == str(models)
    assert mod.main(['--a', 'mirror', '--b', 'rookie', '--seconds', '1', '--out-dir', str(tmp_path)]) == 0
    assert seen['models_dir'] is None
