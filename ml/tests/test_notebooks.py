"""Führt alle sechs Notebooks im Schnellmodus aus (Bot-Daten in einem Temp-Ordner, keine Schreibzugriffe auf data/ oder models/)."""
import json
import subprocess
import sys
from pathlib import Path

import nbformat
import pytest
from nbconvert.preprocessors import CellExecutionError, ExecutePreprocessor

from helpers import make_owner_recordings
from tankml.config import REPO_ROOT

NB_DIR = REPO_ROOT / 'ml' / 'notebooks'
OWNER = 'Testbesitzer'
NAMES = ['01_business_understanding', '02_data_understanding', '03_data_preparation',
         '04_modeling', '05_evaluation', '06_deployment']
PHASES = ['Geschäftsverständnis', 'Datenverständnis', 'Datenaufbereitung', 'Modellierung', 'Evaluation', 'Bereitstellung']


@pytest.fixture(scope='module')
def env_dirs(tmp_path_factory):
    base = tmp_path_factory.mktemp('nb')
    rec, models = base / 'recordings', base / 'models'
    subprocess.run([sys.executable, str(REPO_ROOT / 'ml' / 'scripts' / 'generate_bot_data.py'),
                    '--matches', '3', '--seconds', '30', '--out', str(rec)], check=True, capture_output=True)
    make_owner_recordings(rec, OWNER)   # Bot 1 spielt den Besitzer: echter Pfad, kein Demo-Modus
    return rec, models


@pytest.mark.parametrize('name,phase', list(zip(NAMES, PHASES)))
def test_first_cell_names_phase(name, phase):
    nb = nbformat.read(NB_DIR / f'{name}.ipynb', as_version=4)
    first = nb.cells[0]
    assert first.cell_type == 'markdown' and phase in first.source
    assert all(not c.get('outputs') for c in nb.cells if c.cell_type == 'code'), 'Ausgaben gehören nicht ins Repo'


def test_notebooks_run_in_quick_mode(env_dirs, monkeypatch):
    rec, models = env_dirs
    monkeypatch.setenv('TANKML_QUICK', '1')
    monkeypatch.setenv('TANKML_OWNER', OWNER)
    monkeypatch.setenv('TANKML_RECORDINGS_DIR', str(rec))
    monkeypatch.setenv('TANKML_MODELS_DIR', str(models))
    monkeypatch.setenv('MPLBACKEND', 'Agg')
    for name in NAMES:   # in Reihenfolge: 04 schreibt die Modelle, 05/06 lesen sie
        nb = nbformat.read(NB_DIR / f'{name}.ipynb', as_version=4)
        ExecutePreprocessor(timeout=600, kernel_name='python3').preprocess(nb, {'metadata': {'path': str(NB_DIR)}})
        if name == '05_evaluation':
            text = ''.join(o.get('text', '') for c in nb.cells if c.cell_type == 'code' for o in c.get('outputs', []))
            assert 'Testpartien aus mirror_metrics.json: 1' in text, '05 bewertet auf den gespeicherten Testpartien'
    assert (models / 'mirror.json').is_file() and (models / 'progress.json').is_file()
    progress = json.loads((models / 'progress.json').read_text(encoding='utf-8'))
    assert progress['winRates']
    assert progress['mirror']['macroF1'] is not None, '04 schreibt mirror_metrics.json, 05 liest sie'
    assert progress['elo']['ratings'] and any(r['entrant'] == 'adaptive' for r in progress['elo']['ratings'])
    metrics = json.loads((models / 'mirror_metrics.json').read_text(encoding='utf-8'))
    assert metrics['test']['macro_f1'] is not None and metrics['cv']['macro_f1']
    for name in ('learning_curve.csv', 'elo.csv', 'generalization.csv', 'inference.json'):
        assert (models / name).is_file(), f'{name} fehlt'
    for name in ('mirror.json', 'elite.json'):   # ohne übernommene Runde ist der Elite noch der Mirror
        assert 'hyperparams' in json.loads((models / name).read_text(encoding='utf-8'))['meta']


SECTIONS = {
    '04_modeling': ['Macro-F1', 'Precision', 'Konfusionsmatrix', 'Hyperparameter-Suche', 'Ablation', 'Lernkurve',
                    'hyperparams', 'Kreuzvalidierung'],
    '05_evaluation': ['ELO', 'Konfidenzintervall', 'Adaptiv', 'Generalisierung', 'Überanpassung', 'Macro-F1'],
    '06_deployment': ['Inferenz', 'inference.js', '16,7 ms', 'hyperparams'],
}


@pytest.mark.parametrize('name', list(SECTIONS))
def test_notebooks_cover_quality_criteria(name):
    nb = nbformat.read(NB_DIR / f'{name}.ipynb', as_version=4)
    text = '\n'.join(c.source for c in nb.cells)
    missing = [k for k in SECTIONS[name] if k not in text]
    assert not missing, f'{name}: fehlende Abschnitte {missing}'


def _snapshot(*dirs):
    """Pfad -> Größe (None für Ordner); fehlender Ordner -> False."""
    snap = {}
    for d in dirs:
        snap[str(d)] = d.exists()
        if d.exists():
            for p in sorted(d.rglob('*')):
                snap[str(p)] = p.stat().st_size if p.is_file() else None
    return snap


def _assert_untouched(before, after):
    """Keine Datei/kein Ordner neu oder gelöscht, keine Datei kleiner geworden.

    Wachsen darf eine Datei: Läuft gerade eine echte Partie mit Aufzeichnung, schreibt der Server
    parallel in data/recordings – das ist nicht das Notebook.
    """
    assert after.keys() == before.keys(), f'neu/gelöscht: {sorted(after.keys() ^ before.keys())}'
    for path, size in before.items():
        if isinstance(size, int) and not isinstance(size, bool):
            assert after[path] >= size, f'{path} wurde verkleinert/überschrieben'
        else:
            assert after[path] == size


def test_demo_mode_leaves_repo_models_and_data_untouched(tmp_path, monkeypatch):
    """Demo-Pfad (leerer Aufnahmeordner, kein TANKML_MODELS_DIR): models/ und data/ im Repo bleiben unverändert."""
    empty = tmp_path / 'leer'
    empty.mkdir()
    monkeypatch.setenv('TANKML_QUICK', '1')
    monkeypatch.setenv('TANKML_RECORDINGS_DIR', str(empty))
    monkeypatch.delenv('TANKML_MODELS_DIR', raising=False)
    monkeypatch.setenv('MPLBACKEND', 'Agg')
    before = _snapshot(REPO_ROOT / 'models', REPO_ROOT / 'data')
    nb = nbformat.read(NB_DIR / '04_modeling.ipynb', as_version=4)
    ExecutePreprocessor(timeout=600, kernel_name='python3').preprocess(nb, {'metadata': {'path': str(NB_DIR)}})
    _assert_untouched(before, _snapshot(REPO_ROOT / 'models', REPO_ROOT / 'data'))
    assert not list(empty.iterdir()), 'Demo-Daten gehören nicht in den (leeren) Aufnahmeordner'


def test_notebook_04_does_not_overwrite_existing_elite(tmp_path, monkeypatch):
    rec, models = tmp_path / 'rec', tmp_path / 'models'
    subprocess.run([sys.executable, str(REPO_ROOT / 'ml' / 'scripts' / 'generate_bot_data.py'),
                    '--matches', '3', '--seconds', '20', '--out', str(rec)], check=True, capture_output=True)
    make_owner_recordings(rec, OWNER)
    monkeypatch.setenv('TANKML_OWNER', OWNER)
    models.mkdir()
    (models / 'elite.json').write_text('{"keep": "me"}', encoding='utf-8')
    monkeypatch.setenv('TANKML_QUICK', '1')
    monkeypatch.setenv('TANKML_RECORDINGS_DIR', str(rec))
    monkeypatch.setenv('TANKML_MODELS_DIR', str(models))
    monkeypatch.setenv('MPLBACKEND', 'Agg')
    nb = nbformat.read(NB_DIR / '04_modeling.ipynb', as_version=4)
    ExecutePreprocessor(timeout=600, kernel_name='python3').preprocess(nb, {'metadata': {'path': str(NB_DIR)}})
    assert (models / 'elite.json').read_text(encoding='utf-8') == '{"keep": "me"}'
    assert (models / 'elite_notebook.json').is_file() and (models / 'elite_notebook_history.json').is_file()


def test_recordings_without_owner_stop_the_notebook(tmp_path, monkeypatch):
    """Es gibt Aufnahmen, aber keine des Besitzers: kein stiller Demo-Modus, sondern ein deutscher Fehler."""
    rec, models = tmp_path / 'rec', tmp_path / 'models'
    rec.mkdir()
    (rec / 'a.jsonl').write_bytes((REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl').read_bytes())
    monkeypatch.setenv('TANKML_QUICK', '1')
    monkeypatch.setenv('TANKML_OWNER', 'Niemand')
    monkeypatch.setenv('TANKML_RECORDINGS_DIR', str(rec))
    monkeypatch.setenv('TANKML_MODELS_DIR', str(models))
    nb = nbformat.read(NB_DIR / '03_data_preparation.ipynb', as_version=4)
    with pytest.raises(CellExecutionError, match="Keine Daten für Spieler 'Niemand'"):
        ExecutePreprocessor(timeout=600, kernel_name='python3').preprocess(nb, {'metadata': {'path': str(NB_DIR)}})
    assert not models.exists()


def test_notebook_04_protects_mirror_uses_saved_params_and_all_humans(tmp_path, monkeypatch):
    """Vorhandene mirror.json/mirror_metrics.json bleiben, Parameter kommen aus mirror_metrics.json,
    und mit ALL_HUMANS (Voreinstellung) lernen alle Menschen mit (wie train_mirror.py)."""
    rec, models = tmp_path / 'rec', tmp_path / 'models'
    subprocess.run([sys.executable, str(REPO_ROOT / 'ml' / 'scripts' / 'generate_bot_data.py'),
                    '--matches', '3', '--seconds', '20', '--out', str(rec)], check=True, capture_output=True)
    make_owner_recordings(rec, OWNER)
    make_owner_recordings(rec, 'Zweiter', tank_id=2)
    models.mkdir()
    (models / 'mirror.json').write_text('{"keep": "me"}', encoding='utf-8')
    saved = {'params': {'hidden': [64, 64], 'alpha': 1.5, 'learning_rate_init': 0.001, 'max_iter': 200,
                        'class_weight_power': 0.0, 'seed': 0}, 'cv_used_for_selection': True}
    (models / 'mirror_metrics.json').write_text(json.dumps(saved), encoding='utf-8')
    for key, value in (('TANKML_QUICK', '1'), ('TANKML_OWNER', OWNER), ('TANKML_RECORDINGS_DIR', str(rec)),
                       ('TANKML_MODELS_DIR', str(models)), ('MPLBACKEND', 'Agg')):
        monkeypatch.setenv(key, value)
    nb = nbformat.read(NB_DIR / '04_modeling.ipynb', as_version=4)
    ExecutePreprocessor(timeout=600, kernel_name='python3').preprocess(nb, {'metadata': {'path': str(NB_DIR)}})
    assert (models / 'mirror.json').read_text(encoding='utf-8') == '{"keep": "me"}'
    assert json.loads((models / 'mirror_metrics.json').read_text(encoding='utf-8')) == saved
    model = json.loads((models / 'mirror_notebook.json').read_text(encoding='utf-8'))
    assert model['meta']['hyperparams']['alpha'] == 1.5
    assert model['meta']['players'] == [OWNER, 'Zweiter'] and model['meta']['allHumans'] is True
    metrics = json.loads((models / 'mirror_notebook_metrics.json').read_text(encoding='utf-8'))
    assert metrics['cv_used_for_selection'] is True and metrics['params']['alpha'] == 1.5
