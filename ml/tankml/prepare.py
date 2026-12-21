"""Datenaufbereitung: Besitzer filtern, bereinigen, Merkmale wählen, nach Partie splitten, skalieren."""
from dataclasses import dataclass

import numpy as np
import pandas as pd

from .config import OWNER_NAME
from .io import BASE_COLUMNS

IDLE_MAX_SECONDS = 2.0   # Leerlaufphasen (Aktion 0) länger als das werden gekürzt ...
IDLE_KEEP_SECONDS = 0.5  # ... auf die ersten 0,5 s
SAMPLE_DT = 0.1          # Abstand zweier Messzeilen (alle 6 Ticks bei 60 Ticks/s)


META_COLUMNS = BASE_COLUMNS + ['variant', 'weight']   # variant: Spiegelung (augment); weight: Zeilengewicht (selfplay)


def feature_columns(df):
    return [c for c in df.columns if c not in META_COLUMNS]


def check_same_features(recordings):
    """Verschiedene Merkmalslisten in einem Ordner werden nicht stillschweigend aufgefüllt."""
    ref = None
    for r in recordings:
        names = list(r.header['featureNames'])
        if ref is None:
            ref, ref_name = names, r.path.name
        elif names != ref:
            raise ValueError(f'Aufzeichnungen haben unterschiedliche Merkmalslisten: {ref_name} '
                             f'({len(ref)} Merkmale) und {r.path.name} ({len(names)} Merkmale). '
                             f'Bitte nur Aufzeichnungen derselben Merkmalsversion verwenden.')


def select_owner(df, owner=OWNER_NAME, kinds=('human',)):
    """Zeilen des Besitzers (Name entscheidet; `kinds=None` erlaubt auch Bot-Zeilen, z. B. für Tests).

    `owner=None` nimmt alle Spieler der Arten `kinds` – standardmäßig also alle Menschen."""
    if owner is None:
        rows = df if kinds is None else df[df['kind'].isin(kinds)]
        if rows.empty:
            found = sorted(df['name'].unique().tolist()) if len(df) else []
            raise ValueError(f'Keine Aufzeichnungen von Menschen gefunden. Gefundene Namen: {found}')
        return rows.reset_index(drop=True)
    rows = df[df['name'] == owner]
    if kinds is not None:
        rows = rows[rows['kind'].isin(kinds)]
    if rows.empty:
        found = sorted(df['name'].unique().tolist()) if len(df) else []
        raise ValueError(f"Keine Daten für Spieler '{owner}'. Gefundene Namen: {found}")
    return rows.reset_index(drop=True)


def bot_rows(df, levels=('soldier',)):
    """Zusatzdaten für den Mirror: nur Bot-Zeilen der angegebenen Stufen (Voreinstellung: Soldat)."""
    return df[(df['kind'] == 'bot') & df['level'].isin(list(levels))].reset_index(drop=True)


MIN_ACTION_CLASSES = 3


def _idle_mask(df):
    """True für Zeilen, die zu einer zu langen Leerlaufphase gehören und über die ersten 0,5 s hinausgehen."""
    drop = pd.Series(False, index=df.index)
    keys = [k for k in ('match', 'variant', 'tank') if k in df.columns]
    for _, g in df.sort_values('t').groupby(keys, dropna=False):
        idle = (g['action'] == 0).to_numpy()
        t = g['t'].to_numpy()
        idx = g.index.to_numpy()
        i = 0
        while i < len(g):
            if not idle[i]:
                i += 1
                continue
            j = i
            while j + 1 < len(g) and idle[j + 1]:
                j += 1
            if t[j] - t[i] > IDLE_MAX_SECONDS:
                drop.loc[idx[i:j + 1][(t[i:j + 1] - t[i]) >= IDLE_KEEP_SECONDS]] = True
            i = j + 1
    return drop


def align_to_decision(df):
    """Paart jede Aktion mit dem Zustand der vorherigen Messzeile (0,1 s früher).

    Eine Messzeile wird geschrieben, *nachdem* das Spiel die Tasten angewendet hat. Ein Schuss ist dann
    schon in den Merkmalen zu sehen („Waffe lädt nach“, eigene Kugel unterwegs) – das Modell würde lernen
    „schieße, wenn die Waffe nachlädt“ und im Spiel nie schießen. Der Bot entscheidet dagegen *vor* seiner
    Aktion. Deshalb: Merkmale aus der vorherigen Zeile, die vorigen Tasten (``prev_*``) und die Aktion aus
    der aktuellen. Zeilen ohne direkte Vorgängerzeile (Partiebeginn, nach dem Tod) entfallen.
    """
    if df.empty:
        return df.reset_index(drop=True)
    feats = [c for c in feature_columns(df) if not c.startswith('prev_')]
    keys = [k for k in ('match', 'variant', 'tank') if k in df.columns]
    d = df.sort_values(keys + ['t'])
    prev = d.groupby(keys, sort=False, dropna=False)[feats + ['t']].shift(1)
    ok = ((d['t'] - prev['t']) - SAMPLE_DT).abs() < 0.02
    out = d.copy()
    out[feats] = prev[feats]
    return out[ok].reset_index(drop=True)


def clean(df):
    """Richtet Aktion und Zustand aus (siehe ``align_to_decision``), entfernt tote/spawn-geschützte Zeilen,
    lange Leerlaufphasen und NaN."""
    out = align_to_decision(df)
    if 'alive' in out.columns:
        out = out[out['alive'] != 0]
    if 'self_protected' in out.columns:
        out = out[out['self_protected'] < 0.5]
    out = out.dropna(subset=feature_columns(out) + ['action'])
    if out.empty:
        return out.reset_index(drop=True)
    out = out.drop(index=out.index[_idle_mask(out)])
    return out.reset_index(drop=True)


def select_features(df, names=None):
    cols = list(names) if names is not None else feature_columns(df)
    return [c for c in cols if df[c].std() >= 1e-6]


def split_by_match(df, test=0.2, val=0.1, seed=0):
    """Teilt nach Partie-ID, nie innerhalb einer Partie."""
    matches = np.array(sorted(df['match'].unique()))
    if len(matches) < 3:
        raise ValueError(f'Für Train/Val/Test werden mindestens 3 Partien benötigt, gefunden: {len(matches)}. '
                         f'Bitte mehr Partien aufzeichnen.')
    rng = np.random.default_rng(seed)
    rng.shuffle(matches)
    n_test = max(1, round(len(matches) * test))
    n_val = max(1, round(len(matches) * val))
    n_test = min(n_test, len(matches) - n_val - 1)
    test_m, val_m, train_m = matches[:n_test], matches[n_test:n_test + n_val], matches[n_test + n_val:]
    pick = lambda ms: df[df['match'].isin(ms)].reset_index(drop=True)  # noqa: E731
    return pick(train_m), pick(val_m), pick(test_m)


def fit_scaler(train, features):
    mean = train[features].to_numpy(dtype=float).mean(axis=0)
    std = np.maximum(train[features].to_numpy(dtype=float).std(axis=0), 1e-6)
    return mean, std


def class_weights(y):
    """Balancierte Klassengewichte {Aktion: Gewicht} (n / (k * n_c))."""
    y = np.asarray(y)
    classes, counts = np.unique(y, return_counts=True)
    return {int(c): float(len(y) / (len(classes) * n)) for c, n in zip(classes, counts)}


@dataclass
class Dataset:
    X_train: np.ndarray
    y_train: np.ndarray
    w_train: np.ndarray
    X_val: np.ndarray
    y_val: np.ndarray
    X_test: np.ndarray
    y_test: np.ndarray
    features: list
    mean: np.ndarray
    std: np.ndarray


def build_dataset(df_owner, df_bots=None, bot_weight=0.3, test=0.2, val=0.1, seed=0, balance=False,
                  df_aug=None, aug_weight=1.0, df_weighted=None, weighted_share=None):
    """Bereinigt, splittet nach Partie und skaliert.

    Bot-Daten (optional) nur im Training, mit kleinerem Gewicht. Gespiegelte Zeilen des Besitzers
    (``df_aug``, siehe ``tankml.augment``) werden nur für Partien aufgenommen, die im Training liegen –
    Validierung und Test bleiben echte, ungespiegelte Daten. ``df_weighted`` (Spalte ``weight``, z. B. Selbstspiel
    des Elite) kommt ebenfalls nur ins Training; mit ``weighted_share`` (0 < Anteil < 1) werden diese Gewichte so
    skaliert, dass sie diesen Anteil am gesamten Trainingsgewicht haben.
    """
    owner = clean(df_owner)
    if owner.empty:
        raise ValueError('Nach der Bereinigung sind keine Daten des Spielers übrig.')
    train, val_df, test_df = split_by_match(owner, test, val, seed)
    w = np.ones(len(train))
    if df_aug is not None and len(df_aug):
        aug = clean(df_aug)
        aug = aug[aug['match'].isin(train['match'].unique())]
        train = pd.concat([train, aug], ignore_index=True)
        w = np.concatenate([w, np.full(len(aug), float(aug_weight))])
    if df_bots is not None and len(df_bots):
        bots = clean(df_bots)
        bots = bots[~bots['match'].isin(owner['match'].unique())]
        train = pd.concat([train, bots], ignore_index=True)
        w = np.concatenate([w, np.full(len(bots), float(bot_weight))])
    if df_weighted is not None and len(df_weighted):
        extra = clean(df_weighted)
        extra = extra[~extra['match'].isin(owner['match'].unique())]
        we = extra['weight'].to_numpy(dtype=float)
        if weighted_share is not None and len(we) and we.sum() > 0:
            if not 0 < weighted_share < 1:
                raise ValueError('weighted_share muss zwischen 0 und 1 liegen.')
            we = we * (weighted_share / (1 - weighted_share) * w.sum() / we.sum())
        train = pd.concat([train, extra], ignore_index=True)
        w = np.concatenate([w, we])
    n_classes = train['action'].nunique()
    if n_classes < MIN_ACTION_CLASSES:
        raise ValueError(f'Im Training kommen nur {n_classes} verschiedene Aktionen vor; für das Modell werden '
                         f'mindestens {MIN_ACTION_CLASSES} verschiedene Aktionen benötigt. Bitte mehr bzw. '
                         f'abwechslungsreicher spielen und aufzeichnen.')
    features = select_features(train)
    mean, std = fit_scaler(train, features)
    scale = lambda d: (d[features].to_numpy(dtype=float) - mean) / std  # noqa: E731
    y_train = train['action'].to_numpy(dtype=int)
    if balance:
        cw = class_weights(y_train)
        w = w * np.array([cw[a] for a in y_train])
    return Dataset(scale(train), y_train, w, scale(val_df), val_df['action'].to_numpy(dtype=int),
                   scale(test_df), test_df['action'].to_numpy(dtype=int), features, mean, std)
