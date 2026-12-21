"""Skript ablation.py: Varianten mit/ohne Spiegelung (Bot-Varianten werden ohne Bot-Ordner übersprungen)."""
import csv
import importlib.util

from tankml.config import REPO_ROOT
from test_cv import write_recordings

COLUMNS = ['variant', 'macro_f1_mean', 'macro_f1_std', 'accuracy_mean', 'balanced_accuracy_mean', 'fire_f1_mean']


def _load():
    spec = importlib.util.spec_from_file_location('ablation', REPO_ROOT / 'ml' / 'scripts' / 'ablation.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _read(path):
    with open(path, newline='', encoding='utf-8') as f:
        return list(csv.DictReader(f))


def test_ablation_variants(tmp_path):
    rec = write_recordings(tmp_path / 'rec', n=4, tiny=False)
    out = tmp_path / 'ablation.csv'
    args = ['--data', str(rec), '--owner', 'Tester', '--variants', 'none,mirror', '--k', '2', '--max-iter', '20',
            '--bot-data', str(tmp_path / 'gibtsnicht'), '--out', str(out)]
    assert _load().main(args) == 0
    rows = _read(out)
    assert [r['variant'] for r in rows] == ['none', 'mirror']
    assert list(rows[0]) == COLUMNS
    assert sorted(p.name for p in rec.iterdir()) == sorted(f'm{i}.jsonl' for i in range(4))   # nichts geschrieben


def test_ablation_skips_bot_variants_without_folder(tmp_path, capsys):
    rec = write_recordings(tmp_path / 'rec', n=3, tiny=False)
    out = tmp_path / 'ablation.csv'
    args = ['--data', str(rec), '--owner', 'Tester', '--variants', 'none,soldier_0.1,soldier_0.3', '--k', '2',
            '--max-iter', '10', '--bot-data', str(tmp_path / 'gibtsnicht'), '--out', str(out)]
    assert _load().main(args) == 0
    assert [r['variant'] for r in _read(out)] == ['none']
    text = capsys.readouterr().out
    assert 'übersprungen' in text and 'generate_bot_data.py' in text


def test_ablation_unknown_variant(tmp_path, capsys):
    assert _load().main(['--variants', 'quatsch', '--data', str(tmp_path)]) == 1
    assert 'Unbekannte Variante' in capsys.readouterr().err


def test_default_variants_match_plan():
    assert list(_load().VARIANTS) == ['none', 'mirror', 'soldier_0.1', 'soldier_0.3', 'class_weights']
