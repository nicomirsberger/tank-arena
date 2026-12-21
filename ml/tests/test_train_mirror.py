"""Skript train_mirror.py: Kennzahlen-Datei, Kreuzvalidierung und Hyperparameter-Suche (Fixture-Partien)."""
import csv
import importlib.util
import json

import pytest

from tankml.config import REPO_ROOT
from test_cv import write_recordings

FAST = ['--no-mirror', '--max-iter', '20', '--owner', 'Tester']


def _load():
    spec = importlib.util.spec_from_file_location('train_mirror', REPO_ROOT / 'ml' / 'scripts' / 'train_mirror.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope='module')
def rec_dir(tmp_path_factory):
    return write_recordings(tmp_path_factory.mktemp('tm') / 'rec', n=6, tiny=False)


def test_train_mirror_writes_metrics(rec_dir, tmp_path, capsys):
    out = tmp_path / 'mirror.json'
    assert _load().main(['--data', str(rec_dir), '--out', str(out), '--cv', '--k', '2', *FAST]) == 0
    m = json.loads((tmp_path / 'mirror_metrics.json').read_text(encoding='utf-8'))
    assert 0 <= m['test']['macro_f1'] <= 1 and len(m['test']['per_class']) == 18
    assert len(m['cv']['macro_f1']) == 2 and m['test']['sub']['fire']['f1'][1] >= 0
    assert 0 <= m['baseline'] <= 1 and m['params']['max_iter'] == 20
    model = json.loads(out.read_text(encoding='utf-8'))
    assert model['meta']['hyperparams']['max_iter'] == 20 and 'cvMacroF1' in model['meta']
    text = capsys.readouterr().out
    assert 'Macro-F1' in text and 'F1 Feuern' in text and '±' in text


def test_train_mirror_without_cv(rec_dir, tmp_path):
    assert _load().main(['--data', str(rec_dir), '--out', str(tmp_path / 'mirror.json'), *FAST]) == 0
    m = json.loads((tmp_path / 'mirror_metrics.json').read_text(encoding='utf-8'))
    assert m['cv'] is None and 'macro_f1' in m['test']


def test_train_mirror_tune(rec_dir, tmp_path):
    out = tmp_path / 'mirror.json'
    assert _load().main(['--data', str(rec_dir), '--out', str(out), '--tune', '--grid-small', '--k', '2', *FAST]) == 0
    with open(tmp_path / 'mirror_tuning.csv', newline='', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == 8 and 'macro_f1_mean' in rows[0]
    best = rows[0]
    hp = json.loads(out.read_text(encoding='utf-8'))['meta']['hyperparams']
    assert str(hp['alpha']) == str(float(best['alpha'])) and str(tuple(hp['hidden'])) == best['hidden']
    m = json.loads((tmp_path / 'mirror_metrics.json').read_text(encoding='utf-8'))
    assert m['cv'] is not None


def test_full_grid_has_36_combinations():
    mod = _load()
    n = 1
    for v in mod.GRID.values():
        n *= len(v)
    assert n == 36 and mod.GRID['alpha'] == [0.3, 1.0, 3.0, 10.0]
