"""Laden der JSONL-Aufzeichnungen des Spiels."""
import hashlib
import json
import os
import tempfile
import warnings
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

from .config import DEFAULT_CACHE_DIR, FEATURES_VERSION, RECORDINGS_DIR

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


def _features_version(path):
    """Merkmalsversion aus der Kopfzeile (ältere Aufzeichnungen ohne Angabe: 1); None, wenn unlesbar."""
    try:
        with open(path, encoding='utf-8') as f:
            head = json.loads(f.readline())
    except (OSError, ValueError):
        return None
    if not isinstance(head, dict) or head.get('type') != 'header':
        return None
    return head.get('featuresVersion', 1)


def _cache_dir(directory):
    """Cache für umgerechnete Kopien: für data/recordings unter data/cache, für andere Ordner im Temp-Ordner."""
    if os.environ.get('TANKML_CACHE_DIR'):
        return Path(os.environ['TANKML_CACHE_DIR'])
    directory = Path(directory).resolve()
    if directory == Path(RECORDINGS_DIR).resolve():
        return DEFAULT_CACHE_DIR
    key = hashlib.sha1(str(directory).encode('utf-8')).hexdigest()[:12]
    return Path(tempfile.gettempdir()) / 'tankml_cache' / key / f'features-v{FEATURES_VERSION}'


def upgrade_paths(files, cache):
    """Ersetzt Aufzeichnungen mit älterer Merkmalsversion durch neu berechnete Kopien im Cache.

    Das Spiel (Headless-Runner) rechnet die Merkmale aus den gespeicherten Schnappschüssen neu aus.
    Die Originaldateien bleiben unverändert; eine Kopie wird neu erzeugt, wenn das Original neuer ist.
    """
    out, sim = [], None
    try:
        for p in files:
            version = _features_version(p)
            if version is None or version == FEATURES_VERSION:
                out.append(p)
                continue
            target = cache / p.name
            if not target.exists() or target.stat().st_mtime_ns < p.stat().st_mtime_ns:
                if sim is None:
                    from .sim import Simulator  # erst bei Bedarf: startet einen Node-Prozess
                    sim = Simulator()
                    print(f'Ältere Aufzeichnungen werden auf Merkmalsversion {FEATURES_VERSION} umgerechnet '
                          f'(Kopien in {cache}) ...')
                cache.mkdir(parents=True, exist_ok=True)
                tmp = target.with_suffix('.tmp')
                try:
                    sim.refeaturize(p, tmp)
                except RuntimeError as err:
                    warnings.warn(f'{p.name}: konnte nicht umgerechnet werden ({err}); wird übersprungen.')
                    tmp.unlink(missing_ok=True)
                    continue
                tmp.replace(target)
            out.append(target)
    finally:
        if sim is not None:
            sim.close()
    return out


def load_all(directory=RECORDINGS_DIR):
    """Lädt alle *.jsonl eines Ordners -> (Liste von Recording, DataFrame aller Samples).
    Ältere Merkmalsversionen werden automatisch umgerechnet (siehe ``upgrade_paths``).
    Beschädigte Dateien (z. B. ohne Kopfzeile) werden mit Warnung übersprungen."""
    files = sorted(Path(directory).glob('*.jsonl')) if Path(directory).is_dir() else []
    files = upgrade_paths(files, _cache_dir(directory))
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
