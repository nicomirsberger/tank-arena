"""Laden der JSONL-Aufzeichnungen des Spiels."""
import json
import warnings
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

from .config import RECORDINGS_DIR

BASE_COLUMNS = ['match', 't', 'tank', 'name', 'kind', 'level', 'action', 'keys']


@dataclass
class Recording:
    path: Path
    header: dict
    samples: pd.DataFrame
    snaps: list = field(default_factory=list)
    events: pd.DataFrame = None
    result: dict = None


def load_recording(path):
    """Lädt eine Aufzeichnung. Eine abgebrochene letzte Zeile wird mit Warnung übersprungen."""
    path = Path(path)
    header, snaps, samples, events, result = None, [], [], [], None
    with open(path, encoding='utf-8') as f:
        lines = [ln for ln in f.read().splitlines() if ln.strip()]
    for i, line in enumerate(lines):
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            warnings.warn(f'{path.name}: Zeile {i + 1} unvollständig, wird übersprungen '
                          f'(Aufzeichnung wohl abgebrochen).')
            continue
        kind = obj.get('type')
        if kind == 'header':
            header = obj
        elif kind == 'snap':
            snaps.append(obj)
        elif kind == 'sample':
            samples.append(obj)
        elif kind == 'event':
            events.append(obj)
        elif kind == 'result':
            result = obj
    if header is None:
        raise ValueError(f'{path.name}: Kopfzeile (header) fehlt oder ist beschädigt.')
    names = header['featureNames']
    rows = [[path.stem, s['t'], s['tank'], s['name'], s['kind'], s['level'], s['action'], s['keys']]
            + list(s['feat']) for s in samples]
    df = pd.DataFrame(rows, columns=BASE_COLUMNS + list(names))
    ev = pd.DataFrame([{'t': e['t'], 'name': e['name'], 'data': e['data']} for e in events],
                      columns=['t', 'name', 'data'])
    return Recording(path, header, df, snaps, ev, result)


def load_all(directory=RECORDINGS_DIR):
    """Lädt alle *.jsonl eines Ordners -> (Liste von Recording, DataFrame aller Samples).
    Beschädigte Dateien (z. B. ohne Kopfzeile) werden mit Warnung übersprungen."""
    files = sorted(Path(directory).glob('*.jsonl')) if Path(directory).is_dir() else []
    recs = []
    for p in files:
        try:
            recs.append(load_recording(p))
        except (ValueError, KeyError, TypeError, OSError) as err:
            # Eine kaputte Datei soll nicht alle anderen blockieren
            warnings.warn(f'{p.name}: Datei ist beschädigt und wird übersprungen ({err}).')
    if not recs:
        return [], pd.DataFrame(columns=BASE_COLUMNS)
    return recs, pd.concat([r.samples for r in recs], ignore_index=True)
