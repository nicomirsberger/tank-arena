"""Kreuzvalidierung nach Partie, Hyperparameter-Suche und Lernkurve für den Mirror.

Eine einzelne Zufallsaufteilung ist bei wenigen, sehr unterschiedlich langen Partien Glückssache (eine Partie
kann mehr als ein Drittel aller Zeilen haben). Darum: k Folds über die Partien (``GroupKFold``), jede Partie ist
genau einmal Testpartie, nie liegt eine Partie gleichzeitig in Training und Test. Sehr kleine Partien
(< ``min_rows`` Zeilen nach ``clean``) sind nie Testpartie – ihre Kennzahlen wären reiner Zufall –, sie lernen
aber immer mit. Gespiegelte Zeilen (Augmentation) und Bot-Daten kommen nur ins Training, der Scaler wird nur aus
den Trainingsdaten des Folds berechnet (wie ``prepare.build_dataset``).
"""
import itertools

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

from .config import SEED
from .metrics import classification_metrics, flat_scalars
from .model import train_mlp
from .prepare import Dataset, clean, fit_scaler, select_features

NON_METRIC = ('fold', 'test_matches', 'n_test', 'n_train', 'n_train_matches', 'repeat', 'fraction')


def _prepared(df_owner, df_aug=None, df_bots=None):
    owner = clean(df_owner)
    if owner.empty:
        raise ValueError('Nach der Bereinigung sind keine Daten des Spielers übrig.')
    aug = clean(df_aug) if df_aug is not None and len(df_aug) else None
    bots = None
    if df_bots is not None and len(df_bots):
        bots = clean(df_bots)
        bots = bots[~bots['match'].isin(owner['match'].unique())]
    return owner, aug, bots


def _folds(owner, k, min_rows):
    """Liste (test_matches) je Fold; nur Partien mit mindestens `min_rows` Zeilen werden getestet."""
    sizes = owner.groupby('match').size()
    eligible = sorted(sizes[sizes >= min_rows].index)
    if len(eligible) < 2:
        raise ValueError(f'Für die Kreuzvalidierung werden mindestens 2 Partien mit je mindestens {min_rows} '
                         f'Zeilen benötigt, gefunden: {len(eligible)}. Bitte mehr Partien aufzeichnen.')
    k = min(k, len(eligible))
    groups = np.array(eligible)
    # GroupKFold verteilt die Partien so, dass alle Folds etwa gleich viele Zeilen haben
    rows = sizes[eligible].to_numpy()
    X = np.zeros((int(rows.sum()), 1))
    g = np.repeat(groups, rows)
    return [sorted(set(g[test])) for _, test in GroupKFold(n_splits=k).split(X, groups=g)]


def _fit_eval(train_owner, test_df, aug, bots, bot_weight, params, seed):
    """Trainiert auf `train_owner` (+ Spiegelungen dieser Partien + Bots) und bewertet auf `test_df`."""
    train, w = train_owner, [np.ones(len(train_owner))]
    if aug is not None:
        a = aug[aug['match'].isin(train_owner['match'].unique())]
        train = pd.concat([train, a], ignore_index=True)
        w.append(np.ones(len(a)))
    if bots is not None and len(bots):
        train = pd.concat([train, bots], ignore_index=True)
        w.append(np.full(len(bots), float(bot_weight)))
    features = select_features(train)
    mean, std = fit_scaler(train, features)
    scale = lambda d: (d[features].to_numpy(dtype=float) - mean) / std  # noqa: E731
    empty = np.zeros((0, len(features)))
    ds = Dataset(scale(train), train['action'].to_numpy(dtype=int), np.concatenate(w), empty, np.zeros(0, int),
                 empty, np.zeros(0, int), features, mean, std)
    clf = train_mlp(ds, params=params, seed=seed)
    m = classification_metrics(test_df['action'].to_numpy(dtype=int), clf.predict_proba(scale(test_df)), clf.classes_)
    return flat_scalars(m), len(train)


def _cv(owner, aug, bots, bot_weight, params, k, min_rows, seed):
    rows = []
    for i, test_m in enumerate(_folds(owner, k, min_rows)):
        is_test = owner['match'].isin(test_m)
        scores, n_train = _fit_eval(owner[~is_test], owner[is_test], aug, bots, bot_weight, params, seed)
        rows.append({'fold': i, 'test_matches': list(test_m), 'n_test': int(is_test.sum()), 'n_train': n_train,
                     **scores})
    return pd.DataFrame(rows)


def cross_validate(df_owner, df_aug=None, df_bots=None, bot_weight=0.3, params=None, k=5, min_rows=50, seed=SEED):
    """k-fache Kreuzvalidierung nach Partie -> eine Zeile je Fold (fold, test_matches, n_test, Kennzahlen)."""
    owner, aug, bots = _prepared(df_owner, df_aug, df_bots)
    return _cv(owner, aug, bots, bot_weight, params, k, min_rows, seed)


def summarize(cv_df):
    """{Kennzahl: (Mittelwert, Standardabweichung)} über die Folds (Stichproben-Std; bei einem Fold 0)."""
    out = {}
    for col in cv_df.columns:
        if col in NON_METRIC or not pd.api.types.is_numeric_dtype(cv_df[col]):
            continue
        v = cv_df[col].to_numpy(dtype=float)
        out[col] = (float(v.mean()), float(v.std(ddof=1)) if len(v) > 1 else 0.0)
    return out


def grid_search(df_owner, df_aug, grid, df_bots=None, bot_weight=0.3, params=None, k=5, min_rows=50, seed=SEED,
                on_result=None):
    """Probiert alle Kombinationen aus `grid` ({Name: [Werte]}) per Kreuzvalidierung aus.

    -> DataFrame (Spalten ``params`` + je Grid-Parameter + ``macro_f1_mean, macro_f1_std, accuracy_mean`` u. a.;
    ``summary`` = vollständiges ``summarize``-Ergebnis der Kombination),
    absteigend nach CV-Macro-F1. `on_result(i, n, zeile)` meldet den Fortschritt."""
    owner, aug, bots = _prepared(df_owner, df_aug, df_bots)
    keys = list(grid)
    combos = list(itertools.product(*(grid[key] for key in keys)))
    rows = []
    for i, values in enumerate(combos):
        combo = dict(zip(keys, values))
        s = summarize(_cv(owner, aug, bots, bot_weight, {**(params or {}), **combo}, k, min_rows, seed))
        row = {'params': combo, **{key: (str(v) if isinstance(v, tuple) else v) for key, v in combo.items()},
               'macro_f1_mean': s['macro_f1'][0], 'macro_f1_std': s['macro_f1'][1],
               'accuracy_mean': s['accuracy'][0], 'balanced_accuracy_mean': s['balanced_accuracy'][0],
               'fire_f1_mean': s['fire_f1'][0], 'summary': s}
        rows.append(row)
        if on_result:
            on_result(i + 1, len(combos), row)
    return pd.DataFrame(rows).sort_values('macro_f1_mean', ascending=False, kind='stable').reset_index(drop=True)


def learning_curve(df_owner, df_aug=None, fractions=(0.25, 0.5, 0.75, 1.0), repeats=3, df_bots=None, bot_weight=0.3,
                   params=None, k=5, min_rows=50, seed=SEED):
    """Lernkurve: Wie gut wird das Modell mit einem Teil der Trainingspartien?

    Die Testfolds bleiben gleich; je Fold und Wiederholung wird eine zufällige Reihenfolge der Trainingspartien
    gezogen und davon der Anteil `fraction` genommen (verschachtelt: größere Anteile enthalten die kleineren).
    -> DataFrame (fraction, n_matches, n_rows, macro_f1_mean, macro_f1_std, accuracy_mean) – n_* sind Mittelwerte."""
    owner, aug, bots = _prepared(df_owner, df_aug, df_bots)
    rng = np.random.default_rng(seed)
    results = {f: [] for f in fractions}
    for test_m in _folds(owner, k, min_rows):
        is_test = owner['match'].isin(test_m)
        train_all, test_df = owner[~is_test], owner[is_test]
        pool = np.array(sorted(train_all['match'].unique()))
        for _ in range(repeats):
            order = rng.permutation(pool)
            for f in fractions:
                n = max(1, int(np.ceil(f * len(pool))))
                part = train_all[train_all['match'].isin(order[:n])]
                scores, _ = _fit_eval(part, test_df, aug, bots, bot_weight, params, seed)
                results[f].append({'n_matches': n, 'n_rows': len(part), **scores})
    rows = []
    for f in fractions:
        r = pd.DataFrame(results[f])
        rows.append({'fraction': f, 'n_matches': float(r['n_matches'].mean()), 'n_rows': float(r['n_rows'].mean()),
                     'macro_f1_mean': float(r['macro_f1'].mean()),
                     'macro_f1_std': float(r['macro_f1'].std(ddof=1)) if len(r) > 1 else 0.0,
                     'accuracy_mean': float(r['accuracy'].mean())})
    return pd.DataFrame(rows)
