#!/usr/bin/env python3
"""Verbessert den Mirror-Bot per Selbstspiel-Evolution zum Elite-Bot."""
import argparse
import csv
import json
import sys
from datetime import datetime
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
    latest = {}   # bestes Modell der letzten fertigen Generation (für Abbruch mit Strg+C)

    def save_elite(model):
        target = out / 'elite.json'
        if target.is_file():
            backup = out / f'elite_backup_{datetime.now().strftime("%Y%m%d-%H%M%S")}.json'
            target.replace(backup)
            print(f'Hinweis: Die vorhandene elite.json wurde als Sicherung nach {backup.name} verschoben.')
        target.write_text(json.dumps(model), encoding='utf-8')
        return target

    def write_history():
        (out / 'elite_history.json').write_text(json.dumps(history, indent=1), encoding='utf-8')
        with open(out / 'elite_history.csv', 'w', newline='', encoding='utf-8') as f:
            w = csv.DictWriter(f, fieldnames=['gen', 'best', 'mean', 'std'])
            w.writeheader()
            w.writerows(history)

    def on_generation(gen, best, stats):
        history.append(stats)
        latest['best'] = best
        write_history()
        (out / f'elite_gen_{gen}.json').write_text(json.dumps(best), encoding='utf-8')
        print(f'Generation {gen}/{args.generations}: beste {stats["best"]:.2f}, '
              f'Mittel {stats["mean"]:.2f}, Streuung {stats["std"]:.2f}', flush=True)

    try:
        with SimulatorPool(args.workers) as pool:
            best, _ = evolve(mirror, pool, generations=args.generations, population=args.population,
                                   sigma=args.sigma, seeds_per_eval=args.seeds, seconds=args.seconds,
                                   rng_seed=args.seed, on_generation=on_generation)
    except RuntimeError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        if 'best' not in latest:
            print('\nTraining abgebrochen, bevor eine Generation fertig war – es wurde nichts gespeichert.')
            return 130
        path = save_elite(latest['best'])
        print(f'\nTraining abgebrochen. Das beste Modell bis Generation {len(history)} wurde gespeichert: {path}')
        return 130
    path = save_elite(best)
    print(f'Elite-Modell gespeichert: {path}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
