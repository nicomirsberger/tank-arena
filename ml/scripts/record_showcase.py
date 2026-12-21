#!/usr/bin/env python3
"""Nimmt eine Showcase-Partie zweier Bots auf (für den Replay-Player unter /replay).

Beispiel: python scripts/record_showcase.py --a rookie --b elite --seed 1 --seconds 60
--a/--b ist eine Stufe (rookie, soldier, adaptive, mirror, elite) oder der Pfad zu einem
Modell-JSON (z. B. ein früher Selbstspiel-Stand, um den Lernfortschritt zu zeigen).
Die Aufnahme landet in data/replays/<a>_vs_<b>_<seed>.jsonl (nie in data/recordings).
"""
import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import REPO_ROOT  # noqa: E402
from tankml.sim import Simulator  # noqa: E402

LEVELS = ('rookie', 'soldier', 'adaptive', 'mirror', 'elite')
REPLAY_DIR = REPO_ROOT / 'data' / 'replays'


def bot_spec(value):
    """(Runner-Bot, Kurzname für den Dateinamen) aus einer Stufe oder einem Modellpfad."""
    if value in LEVELS:
        return {'policy': 'level', 'level': value}, value
    path = Path(value)
    if path.suffix == '.json' and path.is_file():
        return {'policy': 'mlp', 'model': str(path.resolve())}, path.stem
    raise ValueError(f'„{value}“ ist weder eine Stufe ({", ".join(LEVELS)}) noch eine vorhandene Modelldatei (.json).')


def safe_name(text):
    """Nur Zeichen, die der Server als Replay-Dateinamen akzeptiert (^[\\w.-]+\\.jsonl$)."""
    return re.sub(r'[^\w.-]', '_', text) or 'bot'


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--a', required=True, help='Stufe oder Modellpfad für Bot A')
    ap.add_argument('--b', required=True, help='Stufe oder Modellpfad für Bot B')
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--seconds', type=float, default=60)
    ap.add_argument('--mode', default='ffa', choices=['ffa', 'teams'])
    ap.add_argument('--out-dir', default=str(REPLAY_DIR), help='Zielordner (Standard data/replays)')
    ap.add_argument('--models-dir', default=None,
                    help='Ordner mit mirror.json/elite.json für die Stufen (Standard: models/ im Projekt)')
    args = ap.parse_args(argv)

    try:
        bot_a, name_a = bot_spec(args.a)
        bot_b, name_b = bot_spec(args.b)
    except ValueError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 2
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f'{safe_name(name_a)}_vs_{safe_name(name_b)}_{args.seed}.jsonl'
    try:
        with Simulator() as sim:
            res = sim.record([bot_a, bot_b], seed=args.seed, out=out, seconds=args.seconds, mode=args.mode,
                             models_dir=args.models_dir)
    except RuntimeError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    print(f'Gespeichert: {out}')
    print(f'Ansehen: npm start, dann http://localhost:3000/replay?file=replays/{out.name}')
    bots = (res.get('result') or {}).get('bots') or []
    if len(bots) == 2:
        print(f'Ergebnis: {name_a} {bots[0]["kills"]} : {bots[1]["kills"]} {name_b} (Abschüsse)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
