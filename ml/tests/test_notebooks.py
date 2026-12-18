"""Führt alle sechs Notebooks im Schnellmodus aus (Bot-Daten in einem Temp-Ordner, keine Schreibzugriffe auf data/ oder models/)."""
import json
import subprocess
import sys
from pathlib import Path

import nbformat
import pytest
from nbconvert.preprocessors import ExecutePreprocessor

from tankml.config import REPO_ROOT

NB_DIR = REPO_ROOT / 'ml' / 'notebooks'
NAMES = ['01_business_understanding', '02_data_understanding', '03_data_preparation',
         '04_modeling', '05_evaluation', '06_deployment']
PHASES = ['Geschäftsverständnis', 'Datenverständnis', 'Datenaufbereitung', 'Modellierung', 'Evaluation', 'Bereitstellung']


@pytest.fixture(scope='module')
def env_dirs(tmp_path_factory):
    base = tmp_path_factory.mktemp('nb')
    rec, models = base / 'recordings', base / 'models'
    subprocess.run([sys.executable, str(REPO_ROOT / 'ml' / 'scripts' / 'generate_bot_data.py'),
                    '--matches', '3', '--seconds', '30', '--out', str(rec)], check=True, capture_output=True)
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
    monkeypatch.setenv('TANKML_RECORDINGS_DIR', str(rec))
    monkeypatch.setenv('TANKML_MODELS_DIR', str(models))
    monkeypatch.setenv('MPLBACKEND', 'Agg')
    for name in NAMES:   # in Reihenfolge: 04 schreibt die Modelle, 05/06 lesen sie
        nb = nbformat.read(NB_DIR / f'{name}.ipynb', as_version=4)
        ExecutePreprocessor(timeout=600, kernel_name='python3').preprocess(nb, {'metadata': {'path': str(NB_DIR)}})
    assert (models / 'mirror.json').is_file() and (models / 'progress.json').is_file()
    assert json.loads((models / 'progress.json').read_text(encoding='utf-8'))['winRates']


def _snapshot(*dirs):
    snap = {}
    for d in dirs:
        snap[str(d)] = d.exists()
        if d.exists():
            for p in sorted(d.rglob('*')):
                snap[str(p)] = (p.stat().st_mtime_ns, p.stat().st_size if p.is_file() else None)
    return snap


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
    assert _snapshot(REPO_ROOT / 'models', REPO_ROOT / 'data') == before
    assert not list(empty.iterdir()), 'Demo-Daten gehören nicht in den (leeren) Aufnahmeordner'


def test_notebook_04_does_not_overwrite_existing_elite(tmp_path, monkeypatch):
    rec, models = tmp_path / 'rec', tmp_path / 'models'
    subprocess.run([sys.executable, str(REPO_ROOT / 'ml' / 'scripts' / 'generate_bot_data.py'),
                    '--matches', '3', '--seconds', '20', '--out', str(rec)], check=True, capture_output=True)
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
