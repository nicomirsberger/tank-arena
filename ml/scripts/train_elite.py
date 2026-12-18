#!/usr/bin/env python3
"""Verbessert den Mirror-Bot per Selbstspiel-Evolution zum Elite-Bot."""
import argparse
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import MODELS_DIR  # noqa: E402
from tankml.evolve import evolve  # noqa: E402
from tankml.export import load_exported  # noqa: E402
from tankml.sim import SimulatorPool  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--start', default=str(MODELS_DIR / 'mirror.json'), help='Startmodell (Mirror)')
    ap.add_argument('--out-dir', default=str(MODELS_DIR), help='Ausgabeordner')
    ap.add_argument('--generations', type=int, default=30)
    ap.add_argument('--population', type=int, default=16)
    ap.add_argument('--sigma', type=float, default=0.05)
    ap.add_argument('--seeds', type=int, default=4, help='Partien pro Gegner und Bewertung')
    ap.add_argument('--seconds', type=int, default=60, help='Spielzeit je Partie')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--seed', type=int, default=0)
    args = ap.parse_args(argv)

    start = Path(args.start)
    if not start.is_file():
        print(f'Fehler: Startmodell {start} nicht gefunden. Zuerst train_mirror.py ausführen.', file=sys.stderr)
        return 1
    try:
        mirror = load_exported(start)
    except (ValueError, OSError) as err:
        print(f'Fehler: Startmodell {start} ist nicht lesbar ({err}).', file=sys.stderr)
        return 1
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)

    history = []

    def write_history():
        print(f'Elite-Modell gespeichert: {out / "elite.json"}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
