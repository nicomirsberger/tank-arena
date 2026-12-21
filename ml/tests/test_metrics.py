"""Kennzahlen-Modul: F1, Precision/Recall je Aktion, Teilaufgaben Drehen/Fahren/Feuern, Log-Loss."""
import numpy as np

from tankml.metrics import SCALARS, classification_metrics


def _onehot(pred, classes):
    P = np.zeros((len(pred), len(classes)))
    for i, a in enumerate(pred):
        P[i, list(classes).index(a)] = 1.0
    return P


def test_perfect_prediction():
    y = np.array([0, 2, 3, 8, 13, 17, 2, 2])
    classes = sorted(set(y))
    m = classification_metrics(y, _onehot(y, classes), classes)
    assert m['macro_f1'] == 1 and m['accuracy'] == 1 and m['balanced_accuracy'] == 1
    assert m['log_loss'] < 1e-6 and m['top3'] == 1
    assert m['confusion'].shape == (18, 18) and m['confusion'].trace() == len(y)
    assert m['sub']['fire']['f1'] == [1.0, 1.0] and m['sub']['turn']['accuracy'] == 1


def test_fire_f1_zero_when_never_predicted():
    y = np.array([1, 3, 2, 3, 8, 9, 0])        # ungerade = mit Feuer
    pred = np.array([0, 2, 2, 2, 8, 8, 0])     # nie Feuer
    classes = [0, 1, 2, 3, 8, 9]
    m = classification_metrics(y, _onehot(pred, classes), classes)
    assert m['sub']['fire']['f1'][1] == 0
    for k in SCALARS:
        assert np.isfinite(m[k]), k
    assert np.isfinite(m['per_class'][['precision', 'recall', 'f1']].to_numpy()).all()


def test_missing_classes_in_proba():
    y = np.array([0, 2, 5, 0])
    classes = [0, 2]
    P = np.array([[0.9, 0.1], [0.2, 0.8], [0.5, 0.5], [0.6, 0.4]])
    m = classification_metrics(y, P, classes)
    assert np.isfinite(m['log_loss']) and m['log_loss'] > 5   # Aktion 5 bekam Wahrscheinlichkeit 0
    pc = m['per_class']
    assert len(pc) == 18 and list(pc.columns) == ['action', 'label', 'precision', 'recall', 'f1', 'support']
    assert pc.loc[5, 'support'] == 1 and pc.loc[5, 'recall'] == 0
    assert m['top3'] == 0.75


def test_macro_f1_ignores_absent_actions():
    """Macro-F1 mittelt über Aktionen, die vorkommen oder vorhergesagt werden – nicht über alle 18."""
    y = np.array([0, 0, 2, 2])
    m = classification_metrics(y, _onehot([0, 0, 2, 0], [0, 2]), [0, 2])
    assert abs(m['macro_f1'] - np.mean([0.8, 2 / 3])) < 1e-9
