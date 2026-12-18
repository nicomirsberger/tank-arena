#!/usr/bin/env python3
"""Turnier Rookie/Soldat/Mirror/Elite, Auswertung der Aufzeichnungen und models/progress.json."""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import MODELS_DIR, OWNER_NAME, RECORDINGS_DIR  # noqa: E402
from tankml.evaluate import build_progress, tournament, write_progress  # noqa: E402
from tankml.export import load_exported  # noqa: E402
from tankml.io import load_all  # noqa: E402
from tankml.sim import SimulatorPool  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--models-dir', default=str(MODELS_DIR))
    ap.add_argument('--recordings', default=str(RECORDINGS_DIR))
    ap.add_argument('--owner', default=OWNER_NAME)
    ap.add_argument('--seeds', type=int, default=10, help='Anzahl Seeds (je Paar zwei Startplätze)')
    ap.add_argument('--seconds', type=int, default=120)
    ap.add_argument('--workers', type=int, default=4)
    args = ap.parse_args(argv)

    models = Path(args.models_dir)
    entrants = {'rookie': {'policy': 'rules', 'level': 'rookie'}, 'soldier': {'policy': 'rules', 'level': 'soldier'}}
    for name in ('mirror', 'elite'):
        path = models / f'{name}.json'
        if path.is_file():
            try:
                entrants[name] = {'policy': 'mlp', 'model': load_exported(path), 'greedy': True}
            except (ValueError, OSError) as err:
                print(f'Warnung: {path} nicht lesbar ({err}), {name} wird übersprungen.', file=sys.stderr)
        else:
            print(f'Hinweis: {path} fehlt, {name} nimmt nicht am Turnier teil.')
    recs, _ = load_all(args.recordings)
    try:
        with SimulatorPool(args.workers) as pool:
            table = tournament(pool, entrants, range(1, args.seeds + 1), seconds=args.seconds)
    except RuntimeError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    print(table.to_string(index=False))
    out = write_progress(build_progress(recs, args.owner, table, models), models / 'progress.json')
    print(f'Gespeichert: {out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
