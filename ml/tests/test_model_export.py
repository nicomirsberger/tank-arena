import json
import subprocess

import numpy as np
import pytest

from tankml.config import REPO_ROOT, RUNNER_CMD
from tankml.export import export_mlp, forward, load_exported
from tankml.io import load_recording
from tankml.model import DEFAULT_ALPHA, baseline_majority, evaluate_classifier, train_mlp
from tankml.prepare import build_dataset


@pytest.fixture
def trained(fixture_path):
    d = load_recording(fixture_path).samples.copy()
    d['match'] = 'm' + (d['t'] // 3).astype(int).astype(str)
    owner = d[d['name'] == 'Bot Soldat 2']
    ds = build_dataset(owner, seed=1)
    # Winziger, deterministischer Bot-Datensatz: hier ist Auswendiglernen erwünscht, daher kaum Regularisierung
    return ds, train_mlp(ds, hidden=(16, 16), max_iter=150, alpha=1e-4)


def test_train_mlp_regularises_by_default(trained):
    ds, _ = trained
    assert DEFAULT_ALPHA >= 1.0
    assert train_mlp(ds, hidden=(8,), max_iter=5).alpha == DEFAULT_ALPHA


def test_smoke_accuracy_vs_baseline(trained):
    ds, clf = trained
    acc = evaluate_classifier(clf, ds.X_test, ds.y_test)['accuracy']
    assert acc > baseline_majority(ds.y_train, ds.y_test) - 0.05


def test_export_matches_sklearn(trained, tmp_path):
    ds, clf = trained
    path = tmp_path / 'm.json'
    export_mlp(clf, ds.features, ds.mean, ds.std, path, {'name': 't'})
    model = load_exported(path)
    assert model['actions'] == 18 and model['layers'][-1]['activation'] == 'softmax'
    raw = ds.X_test[:5] * ds.std + ds.mean
    for xr, xn in zip(raw, ds.X_test[:5]):
        expected = np.zeros(18)
        expected[clf.classes_] = clf.predict_proba(xn.reshape(1, -1))[0]
        assert np.abs(forward(model, xr) - expected).max() < 1e-6


def test_forward_parity_with_node_fixture():
    model = json.loads((REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text())
    out = forward(model, model['meta']['input'])
    assert np.abs(out - np.array(model['meta']['expected'])).max() < 1e-6


def test_exported_model_runs_in_headless_runner(trained, tmp_path):
    ds, clf = trained
    model = export_mlp(clf, ds.features, ds.mean, ds.std, tmp_path / 'm.json', {'name': 't'})
    cmd = {'cmd': 'match', 'seed': 1, 'mode': 'ffa', 'seconds': 10,
           'bots': [{'policy': 'mlp', 'model': model, 'greedy': True}, {'policy': 'rules', 'level': 'rookie'}]}
    inp = json.dumps(cmd) + '\n' + json.dumps({'cmd': 'quit'}) + '\n'
    res = subprocess.run(RUNNER_CMD, input=inp, capture_output=True, text=True, timeout=120)
    first = json.loads(res.stdout.strip().splitlines()[0])
    assert first['ok'] is True, first
