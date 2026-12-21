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


def test_export_writes_hyperparams(trained, tmp_path):
    ds, _ = trained
    clf = train_mlp(ds, params={'hidden': (8,)}, max_iter=5)
    export_mlp(clf, ds.features, ds.mean, ds.std, tmp_path / 'h.json', {'name': 't'})
    hp = load_exported(tmp_path / 'h.json')['meta']['hyperparams']
    assert hp['hidden'] == [8] and hp['alpha'] == 3.0 and hp['max_iter'] == 5
    assert hp['class_weight_power'] == 0.5 and hp['seed'] == 0


def test_export_explicit_hyperparams_win(trained, tmp_path):
    ds, clf = trained
    export_mlp(clf, ds.features, ds.mean, ds.std, tmp_path / 'h.json', hyperparams={'hidden': (3,), 'x': 1})
    assert load_exported(tmp_path / 'h.json')['meta']['hyperparams'] == {'hidden': [3], 'x': 1}


def test_central_params_and_class_weight_power(trained):
    from tankml import config
    from tankml import selfplay as sp
    assert config.MLP_PARAMS == {'hidden': (64, 64), 'alpha': 3.0, 'learning_rate_init': 0.001,
                                 'max_iter': 200, 'class_weight_power': 0.5}
    assert config.SEED == 0
    assert sp.HALF_LIFE == config.SELFPLAY_PARAMS['half_life'] and sp.ROUNDS == config.SELFPLAY_PARAMS['rounds']
    assert set(config.SELFPLAY_PARAMS) == {'half_life', 'window', 'beta', 'w_max', 'self_share', 'keep_rounds',
                                           'rounds', 'matches', 'seconds', 'bench', 'move_min_share',
                                           'class_weight_power'}
    ds, _ = trained
    from tankml.model import sample_weights
    from tankml.prepare import class_weights
    w0 = sample_weights(ds.y_train, ds.w_train, 0.0)
    assert np.allclose(w0, ds.w_train)
    cw = class_weights(ds.y_train)
    w1 = sample_weights(ds.y_train, ds.w_train, 1.0)
    assert np.allclose(w1, ds.w_train * np.array([cw[a] for a in ds.y_train]))
    w5 = sample_weights(ds.y_train, ds.w_train, 0.5)
    assert np.allclose(w5, ds.w_train * np.array([cw[a] for a in ds.y_train]) ** 0.5)
