#!/usr/bin/env python3
"""Erzeugt Bot-gegen-Bot-Aufzeichnungen über den Headless-Runner (Rookie/Soldat-Mischungen)."""
import argparse
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import RECORDINGS_DIR, RUNNER_CMD  # noqa: E402

MIXES = [
    ['rookie', 'soldier'],
    ['soldier', 'soldier'],
    ['rookie', 'rookie'],
    ['rookie', 'soldier', 'soldier'],
]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--matches', type=int, default=20, help='Anzahl der Partien')
    ap.add_argument('--seconds', type=float, default=120, help='Dauer je Partie in Sekunden')
    ap.add_argument('--out', default=str(RECORDINGS_DIR), help='Zielordner')
    ap.add_argument('--seed', type=int, default=1, help='Start-Seed')
    args = ap.parse_args()

    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen(RUNNER_CMD, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def send(cmd):
        proc.stdin.write(json.dumps(cmd) + '\n')
        proc.stdin.flush()
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError('Der Runner hat sich unerwartet beendet.')
        return json.loads(line)

    try:
        for i in range(args.matches):
            seed = args.seed + i
            mix = MIXES[i % len(MIXES)]
            target = out / f'bots_seed{seed}_{"-".join(mix)}.jsonl'
            print(f'Partie {i + 1}/{args.matches}: Seed {seed}, Bots {", ".join(mix)} ...', flush=True)
            res = send({'cmd': 'record', 'seed': seed, 'mode': 'ffa', 'seconds': args.seconds,
                        'bots': [{'policy': 'rules', 'level': lv} for lv in mix], 'out': str(target)})
            if not res.get('ok'):
                raise RuntimeError(f'Runner-Fehler: {res.get("error", res)}')
            print(f'  gespeichert: {res.get("file", target)}', flush=True)
        print(f'Fertig: {args.matches} Aufzeichnungen in {out}')
    finally:
        try:
            send({'cmd': 'quit'})
        except Exception:
            pass
        proc.stdin.close()
        proc.wait(timeout=10)


if __name__ == '__main__':
    main()
