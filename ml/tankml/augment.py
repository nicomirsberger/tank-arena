"""Datenanreicherung durch Spiegeln der Aufzeichnungen.

Die Arena ist links/rechts und oben/unten symmetrisch aufgebaut. Spiegelt man eine ganze Partie
(Panzer, Kugeln, Power-ups, Minen und die Hindernisse aus dem Kopf der Datei), ist das Ergebnis eine
genauso gültige Partie. Aus jeder echten Partie werden so bis zu drei weitere:

* ``x``  – links/rechts gespiegelt (aus „links drehen“ wird „rechts drehen“)
* ``y``  – oben/unten gespiegelt   (ebenfalls links ↔ rechts)
* ``xy`` – beides, also um 180° gedreht (Drehrichtung bleibt gleich)

Die Merkmale werden danach nicht von Hand umgerechnet, sondern vom Spiel selbst neu berechnet
(Befehl ``refeaturize`` des Headless-Runners). So bleiben Wandstrahlen, Gegnerwinkel usw. exakt
konsistent mit dem, was ein Bot im Spiel sehen würde.

Wichtig: Gespiegelte Zeilen behalten die Partie-ID ihrer Quelle. ``build_dataset`` nimmt sie nur für
Trainings-Partien auf; Validierung und Test bestehen weiter nur aus echten Daten (kein Datenleck).
"""
import json
import math
import tempfile
from pathlib import Path

import pandas as pd

from .io import load_recording

ARENA_W, ARENA_H = 1600, 900
KEY_LEFT, KEY_RIGHT = 1, 2
FLIPS = ('x', 'y', 'xy')
_TURN_SWAP = {0: 0, 1: 2, 2: 1}


def _check(flip):
    if flip not in FLIPS:
        raise ValueError(f"Unbekannte Spiegelung '{flip}', erlaubt sind {FLIPS}.")
    return 'x' in flip, 'y' in flip


def _swaps_turns(flip):
    fx, fy = _check(flip)
    return fx != fy


def mirror_action(action, flip):
    """Aktionsindex (turn*6 + move*2 + fire) in der gespiegelten Welt."""
    action = int(action)
    if not _swaps_turns(flip):
        return action
    turn, rest = divmod(action, 6)
    return _TURN_SWAP[turn] * 6 + rest


def mirror_keys(bits, flip):
    """Tasten-Bits in der gespiegelten Welt (Links- und Rechts-Bit tauschen)."""
    bits = int(bits)
    if not _swaps_turns(flip):
        return bits
    left, right = bits & KEY_LEFT, bits & KEY_RIGHT
    bits &= ~(KEY_LEFT | KEY_RIGHT)
    return bits | (KEY_RIGHT if left else 0) | (KEY_LEFT if right else 0)


def _point(obj, fx, fy):
    if fx and 'x' in obj:
        obj['x'] = ARENA_W - obj['x']
    if fy and 'y' in obj:
        obj['y'] = ARENA_H - obj['y']


def _angle(a, fx, fy):
    c, s = math.cos(a), math.sin(a)
    return math.atan2(-s if fy else s, -c if fx else c)


def _mirror_obj(obj, flip, source):
    fx, fy = _check(flip)
    kind = obj.get('type')
    if kind == 'header':
        grid = obj['map']['grid']
        if fy:
            grid = grid[::-1]
        if fx:
            grid = [row[::-1] for row in grid]
        obj['map'] = {**obj['map'], 'grid': grid}
        for s in obj['map'].get('spawns') or []:
            _point(s, fx, fy)
        obj['mirror'] = flip
        obj['mirrorOf'] = obj.get('mirrorOf', source)
    elif kind == 'snap':
        for t in obj['tanks']:
            _point(t, fx, fy)
            t['angle'] = _angle(t['angle'], fx, fy)
        for b in obj['bullets']:
            _point(b, fx, fy)
            if fx:
                b['vx'] = -b['vx']
            if fy:
                b['vy'] = -b['vy']
        for p in obj['powerups']:
            _point(p, fx, fy)
        for m in obj.get('mines') or []:
            _point(m, fx, fy)
    elif kind == 'sample':
        obj['action'] = mirror_action(obj['action'], flip)
        obj['keys'] = mirror_keys(obj['keys'], flip)
    elif kind == 'event' and isinstance(obj.get('data'), dict):
        _point(obj['data'], fx, fy)
    return obj


def mirror_file(src, dst, flip):
    """Schreibt die gespiegelte Aufzeichnung (Merkmale noch nicht neu berechnet). Gibt die Zeilenzahl zurück."""
    src, dst = Path(src), Path(dst)
    _check(flip)
    out = []
    with open(src, encoding='utf-8') as f:
        for line in f:
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                break   # abgeschnittene letzte Zeile einer unterbrochenen Partie
            out.append(json.dumps(_mirror_obj(obj, flip, src.stem), separators=(',', ':')))
    dst.write_text('\n'.join(out) + '\n', encoding='utf-8')
    return len(out)


def augment_recordings(paths, out_dir, sim, flips=FLIPS):
    """Spiegelt jede Aufzeichnung und lässt das Spiel die Merkmale neu berechnen. Gibt die neuen Pfade zurück."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    made = []
    for path in map(Path, paths):
        for flip in flips:
            raw = out_dir / f'{path.stem}__mirror-{flip}.raw.jsonl'
            final = out_dir / f'{path.stem}__mirror-{flip}.jsonl'
            mirror_file(path, raw, flip)
            try:
                sim.refeaturize(raw, final)
            finally:
                raw.unlink(missing_ok=True)
            made.append(final)
    return made


def load_augmented(paths):
    """Lädt gespiegelte Aufzeichnungen; ``match`` = ID der Original-Partie, ``variant`` = Spiegelung."""
    frames = []
    for path in paths:
        rec = load_recording(path)
        df = rec.samples.copy()
        df['match'] = rec.header.get('mirrorOf', Path(path).stem)
        df['variant'] = rec.header.get('mirror', '')   # x / y / xy – beim Ausrichten getrennt halten
        frames.append(df)
    return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()


def mirrored_samples(recordings, sim, flips=FLIPS):
    """Bequeme Variante: spiegelt die gegebenen Aufzeichnungen in einem temporären Ordner und gibt die Zeilen zurück.

    Es wird nichts in ``data/`` geschrieben; die gespiegelten Dateien verschwinden danach wieder.
    """
    with tempfile.TemporaryDirectory(prefix='tankml_mirror_') as tmp:
        paths = augment_recordings([r.path for r in recordings], tmp, sim, flips)
        return load_augmented(paths)


def mirrored_owner_rows(recordings, owner_df, sim, flips=FLIPS):
    """Spiegelt nur die Partien des Besitzers und gibt genau seine Zeilen zurück.

    Die Zeilen werden über Partie + Panzer-ID zugeordnet (nicht über den Namen), damit es auch im
    Demo-Modus funktioniert, in dem ein Bot nur im Speicher zum Besitzer umbenannt wurde.
    Name/Art/Stufe werden aus ``owner_df`` übernommen.
    """
    if owner_df is None or owner_df.empty:
        return pd.DataFrame(columns=owner_df.columns if owner_df is not None else None)
    who = owner_df.drop_duplicates(['match', 'tank']).set_index(['match', 'tank'])[['name', 'kind', 'level']]
    matches = set(who.index.get_level_values('match'))
    recs = [r for r in recordings if Path(r.path).stem in matches]
    if not recs:
        return owner_df.iloc[:0].copy()
    df = mirrored_samples(recs, sim, flips)
    keys = pd.MultiIndex.from_frame(df[['match', 'tank']])
    df = df[keys.isin(who.index)].reset_index(drop=True)
    info = who.loc[pd.MultiIndex.from_frame(df[['match', 'tank']])].reset_index(drop=True)
    df[['name', 'kind', 'level']] = info[['name', 'kind', 'level']]
    return df
