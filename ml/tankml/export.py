"""Export des MLP ins JSON-Format des Spiels (tank-mlp, Version 1) und numpy-Referenz-Vorwärtsdurchlauf."""
import json
from pathlib import Path

import numpy as np

from .config import ACTION_COUNT, FEATURES_VERSION

MISSING_ACTION_BIAS = -30.0


def _jsonable(v):
    if isinstance(v, dict):
        return {str(k): _jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_jsonable(x) for x in v]
    if isinstance(v, np.generic):
        return v.item()
    return v


def export_mlp(clf, features, mean, std, path, meta=None, features_version=FEATURES_VERSION, hyperparams=None):
    """Schreibt das Modell nach `path` und gibt das Dict zurück.

    ``meta['hyperparams']``: `hyperparams`, sonst die von ``train_mlp`` verwendeten Werte (``clf.hyperparams_``)."""
    n_layers = len(clf.coefs_)
    layers = []
    for i, (W, b) in enumerate(zip(clf.coefs_, clf.intercepts_)):
        W, b = np.array(W.T, dtype=float), np.array(b, dtype=float)
        last = i == n_layers - 1
        if last:
            full_W = np.zeros((ACTION_COUNT, W.shape[1]))
            full_b = np.full(ACTION_COUNT, MISSING_ACTION_BIAS)
            for row, cls in enumerate(clf.classes_):
                full_W[int(cls)], full_b[int(cls)] = W[row], b[row]
            W, b = full_W, full_b
        layers.append({'W': W.tolist(), 'b': b.tolist(), 'activation': 'softmax' if last else 'relu'})
    model = {'format': 'tank-mlp', 'version': 1, 'featuresVersion': features_version,
             'features': list(features), 'mean': [float(v) for v in mean], 'std': [float(v) for v in std],
             'layers': layers, 'actions': ACTION_COUNT, 'meta': dict(meta or {})}
    hp = hyperparams if hyperparams is not None else getattr(clf, 'hyperparams_', None)
    if hp is not None:
        model['meta']['hyperparams'] = _jsonable(hp)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(model), encoding='utf-8')
    return model


def load_exported(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def forward(model, x):
    """Wie das JS-Modell: x sind rohe Merkmale in Modellreihenfolge; es wird (x-mean)/std normalisiert."""
    std = np.array([1.0 if abs(s) < 1e-8 else s for s in model['std']])
    a = (np.asarray(x, dtype=float) - np.array(model['mean'])) / std
    for L in model['layers']:
        a = np.array(L['W']) @ a + np.array(L['b'])
        if L['activation'] == 'relu':
            a = np.maximum(a, 0)
        else:
            e = np.exp(a - a.max())
            a = e / e.sum()
    return a
