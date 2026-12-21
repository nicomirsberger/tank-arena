"""Skript train_elite.py: Elite lernt aus Selbstspiel (Ausgaben, Fehler, Sicherung, Abbruch)."""
import csv
import importlib.util
import json
import shutil

import pytest

from helpers import make_owner_recordings
from tankml.config import REPO_ROOT

FIXTURE = REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl'
START = REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json'
TINY = ['--rounds', '1', '--matches', '2', '--seconds', '5', '--bench', '2', '--workers', '1', '--no-mirror']


def _load():
    spec = importlib.util.spec_from_file_location('train_elite', REPO_ROOT / 'ml' / 'scripts' / 'train_elite.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def rec_dir(tmp_path):
    d = tmp_path / 'rec'
    d.mkdir()
    for name in ('a', 'b', 'c'):
        shutil.copy(FIXTURE, d / f'{name}.jsonl')
    make_owner_recordings(d, 'Tester', tank_id=2)
    return d


def _args(rec_dir, out, *extra):
    return ['--start', str(START), '--out-dir', str(out), '--data', str(rec_dir), '--owner', 'Tester', *TINY, *extra]


def test_train_elite_writes_outputs(rec_dir, tmp_path):
    before = sorted(p.name for p in rec_dir.iterdir())
    out = tmp_path / 'out'
    assert _load().main(_args(rec_dir, out)) == 0
    assert json.loads((out / 'elite.json').read_text())['format'] == 'tank-mlp'
    assert (out / 'elite_round_0.json').exists() and (out / 'elite_round_1.json').exists()
    hist = json.loads((out / 'elite_history.json').read_text())
    assert [h['round'] for h in hist] == [0, 1]
    assert set(hist[1]) == {'round', 'vsSoldier', 'vsMirror', 'kd', 'shotsPerMatch', 'distPerMatch', 'accepted'}
    with open(out / 'elite_history.csv', newline='') as f:
        assert len(list(csv.DictReader(f))) == 2
    assert sorted(p.name for p in rec_dir.iterdir()) == before


def test_train_elite_missing_start_model(rec_dir, tmp_path, capsys):
    args = _args(rec_dir, tmp_path / 'o')
    args[1] = str(tmp_path / 'nope.json')
    assert _load().main(args) == 1
    assert 'train_mirror.py' in capsys.readouterr().err


def test_train_elite_unknown_owner(rec_dir, tmp_path, capsys):
    out = tmp_path / 'o'
    args = _args(rec_dir, out)
    args[args.index('Tester')] = 'Niemand'
    assert _load().main(args) == 1
    err = capsys.readouterr().err
    assert 'Keine Daten für Spieler' in err and 'Tester' in err
    assert not (out / 'elite_round_0.json').exists()


def test_train_elite_backs_up_existing_elite(rec_dir, tmp_path, capsys):
    out = tmp_path / 'out'
    out.mkdir()
    (out / 'elite.json').write_text('{"alt": true}', encoding='utf-8')
    assert _load().main(_args(rec_dir, out)) == 0
    backups = list(out.glob('elite_backup_*.json'))
    assert len(backups) == 1 and json.loads(backups[0].read_text()) == {'alt': True}
    assert 'Sicherung' in capsys.readouterr().out


def test_train_elite_keyboard_interrupt_saves_best_accepted(rec_dir, tmp_path, monkeypatch, capsys):
    mod = _load()
    marker = {'format': 'tank-mlp', 'meta': {'round': 0}}
    row = {'round': 0, 'vsSoldier': 0.1, 'vsMirror': 0.5, 'kd': 0.2, 'shotsPerMatch': 3, 'accepted': True}

    def fake_improve(start, owner_df, aug_df, pool, owner_spm, on_round=None, **kw):
        on_round(0, marker, row)
        raise KeyboardInterrupt

    monkeypatch.setattr(mod, 'improve', fake_improve)
    out = tmp_path / 'out'
    assert mod.main(_args(rec_dir, out)) == 130
    assert json.loads((out / 'elite.json').read_text()) == marker
    assert 'abgebrochen' in capsys.readouterr().out


def test_train_elite_interrupt_before_first_round_writes_nothing(rec_dir, tmp_path, monkeypatch, capsys):
    mod = _load()

    def fake_improve(*a, **kw):
        raise KeyboardInterrupt

    monkeypatch.setattr(mod, 'improve', fake_improve)
    out = tmp_path / 'out'
    assert mod.main(_args(rec_dir, out)) == 130
    assert not (out / 'elite.json').exists()
    assert 'abgebrochen' in capsys.readouterr().out


def test_train_elite_runner_error_saves_best_accepted(rec_dir, tmp_path, monkeypatch, capsys):
    mod = _load()
    marker = {'format': 'tank-mlp', 'meta': {'round': 2}}
    row = {'round': 0, 'vsSoldier': 0.1, 'vsMirror': 0.5, 'kd': 0.2, 'shotsPerMatch': 3, 'accepted': True}

    def fake_improve(start, owner_df, aug_df, pool, owner_spm, on_round=None, **kw):
        on_round(0, marker, row)
        raise RuntimeError('Runner abgestürzt')

    monkeypatch.setattr(mod, 'improve', fake_improve)
    out = tmp_path / 'out'
    assert mod.main(_args(rec_dir, out)) == 1
    assert json.loads((out / 'elite.json').read_text()) == marker
    assert 'Runner abgestürzt' in capsys.readouterr().err
