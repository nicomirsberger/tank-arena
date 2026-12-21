#!/usr/bin/env python3
"""Turnier Rookie/Soldat/Adaptiv/Spiegel/Elite und Elite-Runden mit ELO, Auswertung der Aufzeichnungen und models/progress.json."""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import MODELS_DIR, OWNER_NAME, RECORDINGS_DIR  # noqa: E402
from tankml.elo import checkpoint_pool, elo_bootstrap  # noqa: E402
from tankml.evaluate import build_progress, tournament, write_progress  # noqa: E402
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
    ap.add_argument('--rounds-max', type=int, default=None, help='nur die N neuesten Elite-Runden in den Pool (Standard: alle)')
    args = ap.parse_args(argv)

    models = Path(args.models_dir)
    entrants, notes = checkpoint_pool(models)       # wie im Spiel: Mirror und Elite mit Temperatur 1
    if args.rounds_max is not None:
        rounds = [k for k in entrants if k.startswith('elite_round_')]
        for name in rounds[:max(0, len(rounds) - args.rounds_max)]:
            del entrants[name]
    for note in notes:
        print(note, file=sys.stderr if note.startswith('Warnung') else sys.stdout)
    recs, _ = load_all(args.recordings)
    try:
        with SimulatorPool(args.workers) as pool:
            table = tournament(pool, entrants, range(1, args.seeds + 1), seconds=args.seconds, models_dir=models)
    except RuntimeError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    print(table.to_string(index=False))
    elo = elo_bootstrap(table)
    elo.to_csv(models / 'elo.csv', index=False)
    print(elo.round(1).to_string(index=False))
    out = write_progress(build_progress(recs, args.owner, table, models, elo=elo), models / 'progress.json')
    print(f'Gespeichert: {out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
