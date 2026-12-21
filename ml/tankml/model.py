"""Mirror-Modell: MLP-Klassifikator, der die Aktionen des Besitzers nachahmt."""
import inspect

import numpy as np
from sklearn.exceptions import ConvergenceWarning
from sklearn.metrics import confusion_matrix
from sklearn.neural_network import MLPClassifier
import warnings

from .config import ACTION_COUNT, MLP_PARAMS, SEED
from .prepare import class_weights


def baseline_majority(y_train, y_test):
    """Genauigkeit, wenn immer die häufigste Trainingsaktion vorhergesagt wird."""
    vals, counts = np.unique(y_train, return_counts=True)
    return float(np.mean(np.asarray(y_test) == vals[np.argmax(counts)]))


DEFAULT_ALPHA = MLP_PARAMS['alpha']


def merged_params(params=None, **overrides):
    """MLP_PARAMS, schlüsselweise überschrieben von `params` und dann von nicht-None-`overrides`."""
    unknown = set(params or {}) - set(MLP_PARAMS)
    if unknown:
        raise ValueError(f'Unbekannte Hyperparameter: {sorted(unknown)}. Erlaubt: {sorted(MLP_PARAMS)}')
    out = {**MLP_PARAMS, **(params or {})}
    out.update({k: v for k, v in overrides.items() if v is not None})
    out['hidden'] = tuple(int(h) for h in out['hidden'])
    return out


def sample_weights(y, w, class_weight_power=0.0):
    """Zeilengewichte × (n / (k * n_c))^p (Klassengewichte aus ``prepare.class_weights``); p = 0 lässt `w` unverändert."""
    w = np.asarray(w, dtype=float)
    if not class_weight_power:
        return w
    cw = class_weights(y)
    return w * np.array([cw[int(a)] for a in np.asarray(y)]) ** float(class_weight_power)


def train_mlp(ds, params=None, seed=SEED, hidden=None, max_iter=None, alpha=None):
    """Trainiert den MLP mit den Hyperparametern aus ``config.MLP_PARAMS`` (überschreibbar per `params` oder den
    einzelnen Schlüsselwörtern). Gewichte per sample_weight, sonst per gewichtetem Resampling (mit Seed).
    Die verwendeten Werte stehen danach in ``clf.hyperparams_`` (export_mlp schreibt sie ins Modell)."""
    hp = merged_params(params, hidden=hidden, max_iter=max_iter, alpha=alpha)
    clf = MLPClassifier(hidden_layer_sizes=hp['hidden'], max_iter=hp['max_iter'], random_state=seed,
                        alpha=hp['alpha'], learning_rate_init=hp['learning_rate_init'])
    X, y = ds.X_train, ds.y_train
    w = sample_weights(y, ds.w_train, hp['class_weight_power'])
    with warnings.catch_warnings():
        warnings.simplefilter('ignore', ConvergenceWarning)
        if 'sample_weight' in inspect.signature(clf.fit).parameters:
            clf.fit(X, y, sample_weight=w)
        else:
            rng = np.random.default_rng(seed)
            idx = rng.choice(len(y), size=len(y), replace=True, p=w / w.sum())
            clf.fit(X[idx], y[idx])
    clf.hyperparams_ = {**hp, 'seed': int(seed)}
    return clf


def evaluate_classifier(clf, X, y):
    """Genauigkeit, Top-3-Genauigkeit und Konfusionsmatrix (18x18, Aktionen 0..17)."""
    y = np.asarray(y)
    proba = clf.predict_proba(X)
    order = np.argsort(-proba, axis=1)[:, :3]
    pred = clf.classes_[order[:, 0]]
    top3 = float(np.mean([y[i] in clf.classes_[order[i]] for i in range(len(y))]))
    return {'accuracy': float(np.mean(pred == y)), 'top3': top3,
            'confusion': confusion_matrix(y, pred, labels=list(range(ACTION_COUNT)))}
