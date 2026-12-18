"""Mirror-Modell: MLP-Klassifikator, der die Aktionen des Besitzers nachahmt."""
import inspect

import numpy as np
from sklearn.exceptions import ConvergenceWarning
from sklearn.metrics import confusion_matrix
from sklearn.neural_network import MLPClassifier
import warnings

from .config import ACTION_COUNT


def baseline_majority(y_train, y_test):
    """Genauigkeit, wenn immer die häufigste Trainingsaktion vorhergesagt wird."""
    vals, counts = np.unique(y_train, return_counts=True)
    return float(np.mean(np.asarray(y_test) == vals[np.argmax(counts)]))


# L2-Regularisierung: Ohne sie lernt das Netz die Trainingspartien auswendig und rät auf neuen Partien
# schlechter als „immer vor“. Kreuzvalidierung über die eigenen Partien (je eine Partie zurückgehalten):
# alpha 0.0001 -> 25 %, 1 -> 31 %, 3 -> 35 % Genauigkeit (Basislinie 32 %).
DEFAULT_ALPHA = 3.0


def train_mlp(ds, hidden=(64, 64), max_iter=200, seed=0, alpha=DEFAULT_ALPHA):
    """Trainiert den MLP; Gewichte per sample_weight, sonst per gewichtetem Resampling (mit Seed)."""
    clf = MLPClassifier(hidden_layer_sizes=hidden, max_iter=max_iter, random_state=seed, alpha=alpha)
    X, y, w = ds.X_train, ds.y_train, ds.w_train
    with warnings.catch_warnings():
        warnings.simplefilter('ignore', ConvergenceWarning)
        if 'sample_weight' in inspect.signature(clf.fit).parameters:
            clf.fit(X, y, sample_weight=w)
        else:
            rng = np.random.default_rng(seed)
            idx = rng.choice(len(y), size=len(y), replace=True, p=w / w.sum())
            clf.fit(X[idx], y[idx])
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
