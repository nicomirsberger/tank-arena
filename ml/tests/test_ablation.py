"""Skript ablation.py: Varianten mit/ohne Spiegelung (Bot-Varianten werden ohne Bot-Ordner übersprungen)."""
import csv
import importlib.util

from tankml.config import REPO_ROOT
from helpers import write_recordings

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
    assert list(_load().VARIANTS) == ['none', 'mirror', 'soldier_0.1', 'soldier_0.3', 'class_weights_0.5',
                                     'class_weights']


def test_no_final_test_match_in_ablation_cv(tmp_path, monkeypatch):
    """Wie train_mirror.py: Die Testpartien des finalen Splits sind in der Ablation weder Test- noch Trainingspartie."""
    import tankml.cv as cvmod
    from tankml.io import load_all
    from tankml.prepare import clean, select_owner, split_by_match
    rec = write_recordings(tmp_path / 'rec', n=5, tiny=False)
    seen_test, seen_all = set(), set()
    orig = cvmod._cv

    def spy(owner, aug, *a, **kw):
        seen_all.update(owner['match'].unique())
        if aug is not None:
            seen_all.update(aug['match'].unique())
        res = orig(owner, aug, *a, **kw)
        for ms in res['test_matches']:
            seen_test.update(ms)
        return res
    monkeypatch.setattr(cvmod, '_cv', spy)
    args = ['--data', str(rec), '--owner', 'Tester', '--variants', 'none,mirror', '--k', '2', '--max-iter', '10',
            '--bot-data', str(tmp_path / 'gibtsnicht'), '--out', str(tmp_path / 'ablation.csv')]
    assert _load().main(args) == 0
    _, df = load_all(rec)
    final_test = set(split_by_match(clean(select_owner(df, 'Tester')), seed=0)[2]['match'])
    assert final_test and seen_test and not (seen_test & final_test) and not (seen_all & final_test)
