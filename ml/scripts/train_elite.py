#!/usr/bin/env python3
"""Verbessert den Mirror-Bot zum Elite-Bot: Er lernt in Runden aus seinen eigenen Partien.

Jede Runde: viele Partien spielen, Züge vor eigenen Abschüssen höher und Züge vor dem eigenen Tod niedriger
gewichten, neu trainieren (zusammen mit den Zügen des Besitzers) und nur übernehmen, wenn das neue Modell auf
festen Testpartien mindestens so gut ist. Strg+C speichert das beste bisher übernommene Modell.
"""
import argparse
import csv
import json
import os
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml import selfplay as sp  # noqa: E402
from tankml.augment import mirrored_owner_rows  # noqa: E402
from tankml.config import MODELS_DIR, OWNER_NAME, RECORDINGS_DIR, SEED  # noqa: E402
from tankml.export import load_exported  # noqa: E402
from tankml.io import load_all  # noqa: E402
from tankml.prepare import check_same_features, select_owner  # noqa: E402
from tankml.selfplay import improve, owner_shots_per_minute  # noqa: E402
from tankml.sim import Simulator, SimulatorPool  # noqa: E402

HISTORY_FIELDS = ['round', 'vsSoldier', 'vsMirror', 'kd', 'shotsPerMatch', 'distPerMatch', 'accepted', 'note']


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--start', default=str(MODELS_DIR / 'mirror.json'), help='Startmodell (Mirror)')
    ap.add_argument('--out-dir', default=str(MODELS_DIR), help='Ausgabeordner')
    ap.add_argument('--owner', default=os.environ.get('TANKML_OWNER'),
                    help='nur Partien dieses Spielers verwenden (Standard: alle Menschen, z. B. --owner %s)' % OWNER_NAME)
    ap.add_argument('--data', default=str(RECORDINGS_DIR), help='Ordner mit den eigenen Aufzeichnungen')
    ap.add_argument('--rounds', type=int, default=sp.ROUNDS)
    ap.add_argument('--matches', type=int, default=sp.MATCHES, help='Selbstspiel-Partien je Runde')
    ap.add_argument('--seconds', type=int, default=sp.SECONDS, help='Spielzeit je Partie')
    ap.add_argument('--bench', type=int, default=sp.BENCH, help='Testpartien je Gegner (Soldat, Mirror)')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument("--seed", type=int, default=SEED, help="Seed für Split (wie train_mirror.py) und Training")
    ap.add_argument('--half-life', type=float, default=sp.HALF_LIFE)
    ap.add_argument('--window', type=float, default=sp.WINDOW)
    ap.add_argument('--beta', type=float, default=sp.BETA)
    ap.add_argument('--w-max', type=float, default=sp.W_MAX)
    ap.add_argument('--self-share', type=float, default=sp.SELF_SHARE)
    ap.add_argument('--keep-rounds', type=int, default=sp.KEEP_ROUNDS)
    ap.add_argument('--no-mirror', action='store_true', help='eigene Partien nicht spiegeln')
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

    # Zuerst die eigenen Daten prüfen – vor jedem Selbstspiel
    try:
        recs, df = load_all(args.data)
        if not recs:
            raise ValueError(f'Keine Aufzeichnungen (*.jsonl) in {args.data} gefunden.')
        check_same_features(recs)
        owner = select_owner(df, args.owner)
        aug = None
        if not args.no_mirror:
            print(f'Spiegle {owner["match"].nunique()} Partien von Menschen (3 Varianten je Partie) ...')
            with Simulator() as sim:
                aug = mirrored_owner_rows(recs, owner, sim)
    except ValueError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    except RuntimeError as err:
        print(f'Fehler (Headless-Runner): {err}', file=sys.stderr)
        return 1
    owner_spm = owner_shots_per_minute(recs, args.owner)
    print(f'Menschen schießen im Schnitt {owner_spm:.1f}-mal pro Minute; der Elite darf das 0,5- bis 3-Fache.')

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    history = []
    latest = {}   # bestes übernommenes Modell (für Abbruch mit Strg+C)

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
            w = csv.DictWriter(f, fieldnames=HISTORY_FIELDS)
            w.writeheader()
            w.writerows(history)

    def on_round(r, best, row):
        history.append(row)
        latest['best'] = best
        write_history()
        (out / f'elite_round_{r}.json').write_text(json.dumps(best), encoding='utf-8')
        label = 'Start (Mirror)' if r == 0 else f'Runde {r}/{args.rounds}'
        verdict = '' if r == 0 else (' – übernommen' if row['accepted'] else ' – verworfen')
        if row.get('note'):
            verdict += f' ({row["note"]})'
        print(f'{label}: gegen Soldat {row["vsSoldier"]:.0%}, gegen Spiegel {row["vsMirror"]:.0%}, '
              f'K/D {row["kd"]:.2f}, Schüsse/Partie {row["shotsPerMatch"]:.1f}, '
              f'Strecke/Partie {row.get("distPerMatch", 0):.0f} px{verdict}', flush=True)

    try:
        with SimulatorPool(args.workers) as pool:
            best, _ = improve(mirror, owner, aug, pool, owner_spm, rounds=args.rounds, matches=args.matches,
                              seconds=args.seconds, bench=args.bench, self_share=args.self_share,
                              keep_rounds=args.keep_rounds, seed=args.seed, on_round=on_round,
                              half_life=args.half_life, window=args.window, beta=args.beta, w_max=args.w_max)
    except RuntimeError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        if 'best' in latest:
            path = save_elite(latest['best'])
            print(f'Das beste bisher übernommene Modell wurde trotzdem gespeichert: {path}')
        return 1
    except KeyboardInterrupt:
        if 'best' not in latest:
            print('\nTraining abgebrochen, bevor eine Runde fertig war – es wurde nichts gespeichert.')
            return 130
        path = save_elite(latest['best'])
        print(f'\nTraining abgebrochen. Das beste übernommene Modell wurde gespeichert: {path}')
        return 130
    path = save_elite(best)
    print(f'Elite-Modell gespeichert: {path}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
