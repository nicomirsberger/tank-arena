"""Daten für die Notebooks laden – mit Demo-Modus nur dann, wenn es überhaupt keine Aufnahmen gibt."""
import tempfile
from pathlib import Path

import pandas as pd

from .io import load_all
from .prepare import check_same_features, select_owner

DEMO_MIXES = [['rookie', 'soldier'], ['soldier', 'soldier'], ['rookie', 'rookie']]
DEMO_TANK_ID = 1   # in frisch erzeugten Demo-Partien steht dieser Bot für den Besitzer


def default_demo_dir():
    return Path(tempfile.gettempdir()) / 'tankml_demo_recordings'


def _generate_demo(demo_dir, seconds, matches):
    from .sim import Simulator   # erst hier: startet einen Node-Prozess
    demo_dir.mkdir(parents=True, exist_ok=True)
    with Simulator() as sim:
        for i in range(1, matches + 1):
            mix = DEMO_MIXES[(i - 1) % len(DEMO_MIXES)]
            sim.record([{'policy': 'rules', 'level': lv} for lv in mix], seed=i,
                       out=demo_dir / f'bots_seed{i}.jsonl', seconds=seconds)


def _relabel_as_owner(recs, owner, tank_id=DEMO_TANK_ID):
    """Macht Panzer `tank_id` in Kopf, Schnappschüssen und Messwerten zum menschlichen Spieler `owner`."""
    for r in recs:
        for p in r.header['players']:
            if p['id'] == tank_id:
                p.update(name=owner, kind='human', level=None)
        for s in r.snaps:
            for t in s['tanks']:
                if t['id'] == tank_id:
                    t.update(name=owner, kind='human', level=None)
        r.samples.loc[r.samples['tank'] == tank_id, ['name', 'kind', 'level']] = [owner, 'human', None]


def load_or_demo(recordings_dir, owner, demo_dir=None, seconds=30, matches=3):
    """Lädt die Aufnahmen -> (recs, df, owner_df, demo).

    * Es gibt Aufnahmen: Sie werden benutzt. Fehlen darin Daten von `owner`, gibt es einen deutschen
      Fehler mit den gefundenen Namen (kein stiller Wechsel in den Demo-Modus).
    * Es gibt gar keine Aufnahmen: Bot-gegen-Bot-Partien werden in `demo_dir` (Temp-Ordner, nie data/)
      erzeugt, und Bot 1 jeder Partie steht stellvertretend für den Besitzer (`demo` = True).
    """
    recs, df = load_all(recordings_dir)
    if recs:
        check_same_features(recs)
        try:
            owner_df = select_owner(df, owner)
        except ValueError as err:
            raise ValueError(f'{err}. Bitte OWNER_NAME in ml/tankml/config.py (oder die Umgebungsvariable '
                             f'TANKML_OWNER) genau so schreiben wie den Namen im Spiel.') from None
        return recs, df, owner_df, False

    demo_dir = Path(demo_dir) if demo_dir is not None else default_demo_dir()
    if not list(demo_dir.glob('*.jsonl')):
        _generate_demo(demo_dir, seconds, matches)
    recs, _ = load_all(demo_dir)
    check_same_features(recs)
    _relabel_as_owner(recs, owner)
    df = pd.concat([r.samples for r in recs], ignore_index=True)
    return recs, df, select_owner(df, owner), True
