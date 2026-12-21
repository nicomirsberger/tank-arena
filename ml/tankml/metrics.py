"""Kennzahlen für den Mirror-Klassifikator (18 Aktionen).

Genauigkeit allein täuscht: „immer vor“ ist schon oft richtig, und seltene Aktionen wie Feuern fallen kaum ins
Gewicht. Deshalb zusätzlich Balanced Accuracy (mittlerer Recall je Aktion), Macro-F1 (jede Aktion zählt gleich),
Weighted-F1, Log-Loss (wie sicher und richtig die Wahrscheinlichkeiten sind), Top-3 und die Teilaufgaben
Drehen / Fahren / Feuern (Aktion = drehen*6 + fahren*2 + feuern).

Macro-F1 mittelt über die Aktionen, die im Test vorkommen oder vorhergesagt werden (wie scikit-learn ohne
`labels`); Aktionen, die nirgends auftauchen, würden sonst mit F1 = 0 jeden Wert künstlich drücken. Die Tabelle
je Aktion hat dagegen immer alle 18 Zeilen (`labels=range(18)`, `zero_division=0`).
"""
import numpy as np
import pandas as pd
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

from .config import ACTION_COUNT, ACTION_LABELS

EPS = 1e-15
LABELS = list(range(ACTION_COUNT))
SCALARS = ('accuracy', 'balanced_accuracy', 'macro_f1', 'weighted_f1', 'log_loss', 'top3')
SUBTASKS = {'turn': (lambda a: a // 6, 3), 'move': (lambda a: (a % 6) // 2, 3), 'fire': (lambda a: a % 2, 2)}


def full_proba(proba, classes, n=ACTION_COUNT):
    """Wahrscheinlichkeiten auf alle `n` Aktionen verteilen; Aktionen, die das Modell nicht kennt, bekommen 0."""
    proba = np.asarray(proba, dtype=float)
    P = np.zeros((len(proba), n))
    P[:, np.asarray(classes, dtype=int)] = proba
    return P


def _prf(y, pred, labels):
    p, r, f, s = precision_recall_fscore_support(y, pred, labels=labels, zero_division=0)
    return p, r, f, s


def _macro(f, y, pred, labels):
    """Mittel der F1-Werte über Klassen, die in y oder pred vorkommen (0, wenn gar keine)."""
    present = np.isin(labels, np.union1d(y, pred))
    return float(f[present].mean()) if present.any() else 0.0


def _balanced(r, s):
    return float(r[s > 0].mean()) if (s > 0).any() else 0.0


def classification_metrics(y_true, proba, classes):
    """Alle Kennzahlen für wahre Aktionen `y_true` und Wahrscheinlichkeiten `proba` (Spalten = `classes`).

    - ``macro_f1`` (und ``macro_f1`` der Teilaufgaben): scikit-learn-Standard, d. h. ungewichtetes Mittel der F1-Werte
      über die Aktionen, die in `y_true` oder in der Vorhersage vorkommen (y_true ∪ y_pred). Aktionen, die weder
      vorkommen noch vorhergesagt werden, zählen nicht mit.
    - ``balanced_accuracy``: Mittel des Recalls über die Aktionen mit Support > 0 (wie scikit-learn).
    - ``per_class`` (18 Zeilen) und ``confusion`` (18×18) umfassen immer alle 18 Aktionen
      (``labels=range(18)``, ``zero_division=0``); nicht vorkommende Aktionen stehen dort mit 0.
    - Aktionen, die das Modell nicht kennt (fehlen in `classes`), haben Wahrscheinlichkeit 0; Log-Loss wird mit
      eps = 1e-15 geclippt und bleibt endlich.
    """
    y = np.asarray(y_true, dtype=int)
    P = full_proba(proba, classes)
    pred = P.argmax(axis=1)
    p, r, f, s = _prf(y, pred, LABELS)
    top3 = np.argsort(-P, axis=1)[:, :3]
    sub = {}
    for name, (part, k) in SUBTASKS.items():
        yt, yp, labels = part(y), part(pred), list(range(k))
        _, _, fs, _ = _prf(yt, yp, labels)
        sub[name] = {'accuracy': float(np.mean(yt == yp)) if len(y) else 0.0,
                     'macro_f1': _macro(fs, yt, yp, labels), 'f1': [float(v) for v in fs]}
    return {
        'accuracy': float(np.mean(pred == y)) if len(y) else 0.0,
        'balanced_accuracy': _balanced(r, s),
        'macro_f1': _macro(f, y, pred, LABELS),
        'weighted_f1': float((f * s).sum() / s.sum()) if s.sum() else 0.0,
        'log_loss': float(-np.mean(np.log(np.clip(P[np.arange(len(y)), y], EPS, 1.0)))) if len(y) else 0.0,
        'top3': float(np.mean([y[i] in top3[i] for i in range(len(y))])) if len(y) else 0.0,
        'per_class': pd.DataFrame({'action': LABELS, 'label': ACTION_LABELS, 'precision': p, 'recall': r,
                                   'f1': f, 'support': s.astype(int)}),
        'sub': sub,
        'confusion': confusion_matrix(y, pred, labels=LABELS),
    }


def flat_scalars(m):
    """Skalare Kennzahlen plus F1 der Teilaufgaben (Drehen/Fahren als Macro-F1, Feuern als F1 der Klasse „Feuer“)."""
    out = {k: m[k] for k in SCALARS}
    out['turn_f1'] = m['sub']['turn']['macro_f1']
    out['move_f1'] = m['sub']['move']['macro_f1']
    out['fire_f1'] = m['sub']['fire']['f1'][1]
    return out


def to_json(m):
    """Kennzahlen als JSON-taugliches Dict (per_class als Liste von Dicts, Konfusionsmatrix als Liste)."""
    out = flat_scalars(m)
    out['per_class'] = [{k: (v.item() if hasattr(v, 'item') else v) for k, v in row.items()}
                        for row in m['per_class'].to_dict('records')]
    out['sub'] = m['sub']
    out['confusion'] = m['confusion'].tolist()
    return out
