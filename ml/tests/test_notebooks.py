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
