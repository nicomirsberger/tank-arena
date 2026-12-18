"""Hilfen zur Datenexploration (Data Understanding)."""
import numpy as np
import pandas as pd

from .config import ACTION_COUNT, ACTION_LABELS

ARENA_W, ARENA_H = 1600, 900


def _feature_cols(df):
    return [c for c in df.columns if c not in ('match', 't', 'tank', 'name', 'kind', 'level', 'action', 'keys')]


def summary_table(recs):
    """Eine Zeile pro Partie."""
    rows = []
    for r in recs:
        h = r.header
        duration = (r.result or {}).get('duration')
        if duration is None and r.snaps:
            duration = r.snaps[-1]['t']
        row = {
            'Partie': r.path.stem,
            'Datum': str(h.get('startedAt', ''))[:10],
            'Modus': h['settings'].get('mode'),
            'Spieler': len(h['players']),
            'Dauer (s)': round(duration, 1) if duration is not None else None,
        }
        counts = r.samples['kind'].value_counts()
        for kind in ('human', 'bot'):
            row[f'Samples {kind}'] = int(counts.get(kind, 0))
        rows.append(row)
    return pd.DataFrame(rows)


def action_distribution(df, by='kind'):
    """Relative Häufigkeit der 18 Aktionen je Gruppe (Zeilen = Gruppe, Summe 1)."""
    counts = pd.crosstab(df[by], df['action']).reindex(columns=range(ACTION_COUNT), fill_value=0)
    dist = counts.div(counts.sum(axis=1), axis=0)
    dist.columns = ACTION_LABELS
    return dist


def plot_action_distribution(df, ax, by='kind'):
    dist = action_distribution(df, by)
    dist.T.plot.bar(ax=ax)
    ax.set_title('Verteilung der Aktionen')
    ax.set_xlabel('Aktion')
    ax.set_ylabel('Anteil')
    ax.tick_params(axis='x', labelrotation=90)
    return ax


def plot_position_heatmap(recs, name, ax):
    """Aufenthaltsorte eines Spielers (aus den Snapshots) als 2D-Histogramm."""
    xs, ys = [], []
    for r in recs:
        for s in r.snaps:
            for t in s['tanks']:
                if t['name'] == name and t['alive']:
                    xs.append(t['x'])
                    ys.append(t['y'])
    h, _, _ = np.histogram2d(xs, ys, bins=[32, 18], range=[[0, ARENA_W], [0, ARENA_H]])
    ax.imshow(h.T, origin='upper', extent=[0, ARENA_W, ARENA_H, 0], cmap='hot', aspect='equal')
    ax.set_title(f'Aufenthaltsorte: {name}')
    ax.set_xlabel('x-Position')
    ax.set_ylabel('y-Position')
    return ax


def plot_feature_hist(df, feature, by, ax):
    for key, grp in df.groupby(by):
        ax.hist(grp[feature], bins=30, alpha=0.5, density=True, label=str(key))
    ax.set_title(f'Verteilung von {feature}')
    ax.set_xlabel(feature)
    ax.set_ylabel('Dichte')
    ax.legend()
    return ax


def quality_report(df):
    """Einfache Datenqualitätskennzahlen."""
    feats = _feature_cols(df)
    n = len(df)
    return {
        'zeilen': n,
        'nan_werte': int(df.isna().sum().sum()),
        'duplikate': int(df[feats + ['action', 'tank', 'match']].duplicated().sum()) if n else 0,
        'idle_anteil': float((df['action'] == 0).mean()) if n else 0.0,
        'samples_pro_partie': df['match'].value_counts().to_dict() if n else {},
    }
