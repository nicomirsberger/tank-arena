#!/usr/bin/env python3
"""Ablationsstudie für den Mirror: Was bringt welche Zutat? Vergleich per Kreuzvalidierung nach Partie.

Varianten (jeweils CV-Macro-F1 auf echten, ungespiegelten Menschen-Partien):
  none           ohne Datenanreicherung
  mirror         mit Spiegel-Augmentation (links/rechts, oben/unten, 180°)
  soldier_0.1    Spiegelung + Soldat-Bot-Daten mit Gewicht 0,1
  soldier_0.3    Spiegelung + Soldat-Bot-Daten mit Gewicht 0,3
  class_weights_0.5  Spiegelung + halbe Klassengewichte (class_weight_power = 0,5, Standard)
  class_weights  Spiegelung + volle Klassengewichte (class_weight_power = 1)

Wie bei train_mirror.py werden zuerst die finalen Testpartien bestimmt (split_by_match(clean(owner), seed)); die
Kreuzvalidierung läuft nur auf den übrigen Partien, damit die Entscheidung über Zutaten die Testpartien nie sieht.

Soldat-Daten kommen aus --bot-data (Standard data/bot_recordings); fehlt der Ordner, werden diese Varianten
übersprungen. Erzeugen mit: python ml/scripts/generate_bot_data.py --matches 40 --out data/bot_recordings
"""
import argparse
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import MODELS_DIR, OWNER_NAME, RECORDINGS_DIR, REPO_ROOT, SEED  # noqa: E402
from tankml.cv import cross_validate, summarize  # noqa: E402
from tankml.io import load_all  # noqa: E402
from tankml.augment import mirrored_owner_rows  # noqa: E402
from tankml.prepare import bot_rows, check_same_features, clean, select_owner, split_by_match  # noqa: E402
from tankml.sim import Simulator  # noqa: E402

BOT_DIR = REPO_ROOT / 'data' / 'bot_recordings'
# Name -> (Beschreibung, Spiegelung?, Bot-Gewicht oder None, Hyperparameter)
# Ohne Klassengewichte festgelegt (unabhängig vom Standard in config.MLP_PARAMS), damit jede Variante genau eine Zutat ändert.
NO_CW = {'class_weight_power': 0.0}
VARIANTS = {
    'none': ('ohne Augmentation', False, None, NO_CW),
    'mirror': ('mit Spiegel-Augmentation', True, None, NO_CW),
    'soldier_0.1': ('Spiegelung + Soldat-Daten (Gewicht 0,1)', True, 0.1, NO_CW),
    'soldier_0.3': ('Spiegelung + Soldat-Daten (Gewicht 0,3)', True, 0.3, NO_CW),
    'class_weights_0.5': ('Spiegelung + halbe Klassengewichte', True, None, {'class_weight_power': 0.5}),
    'class_weights': ('Spiegelung + volle Klassengewichte', True, None, {'class_weight_power': 1.0}),
}
COLUMNS = ['variant', 'macro_f1_mean', 'macro_f1_std', 'accuracy_mean', 'balanced_accuracy_mean', 'fire_f1_mean']


def load_bots(path):
    """Soldat-Zeilen aus `path` oder None (mit Grund), wenn es keine gibt."""
    path = Path(path)
    if not path.is_dir():
        return None, f'Ordner {path} fehlt'
    recs, df = load_all(path)
    if not recs:
        return None, f'keine Aufzeichnungen in {path}'
    check_same_features(recs)
    bots = bot_rows(df)
    return (bots, None) if len(bots) else (None, f'keine Soldat-Zeilen in {path}')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--owner', default=None, help='nur Partien dieses Spielers (Standard: alle Menschen, z. B. %s)' % OWNER_NAME)
    ap.add_argument('--data', default=str(RECORDINGS_DIR), help='Ordner mit Menschen-Aufzeichnungen')
    ap.add_argument('--bot-data', default=str(BOT_DIR), help='Ordner mit Soldat-Aufzeichnungen')
    ap.add_argument('--variants', default=','.join(VARIANTS), help='Komma-Liste, Standard: alle')
    ap.add_argument('--k', type=int, default=5, help='Anzahl Folds (Standard 5)')
    ap.add_argument('--min-rows', type=int, default=50, help='kleinere Partien sind nie Testpartie')
    ap.add_argument('--max-iter', type=int, default=None, help='Trainings-Epochen (Standard aus config.MLP_PARAMS)')
    ap.add_argument('--seed', type=int, default=SEED)
    ap.add_argument('--out', default=str(MODELS_DIR / 'ablation.csv'))
    args = ap.parse_args(argv)

    names = [v.strip() for v in args.variants.split(',') if v.strip()]
    unknown = [v for v in names if v not in VARIANTS]
    if unknown or not names:
        print(f'Fehler: Unbekannte Variante(n) {unknown}. Erlaubt: {", ".join(VARIANTS)}', file=sys.stderr)
        return 1
    base = {'max_iter': args.max_iter} if args.max_iter else {}
    try:
        recs, df = load_all(args.data)
        if not recs:
            raise ValueError(f'Keine Aufzeichnungen (*.jsonl) in {args.data} gefunden.')
        check_same_features(recs)
        owner = select_owner(df, args.owner)
        # Finaler Split wie in train_mirror.py: Testpartien bleiben aus der gesamten Ablation draußen (kein Datenleck)
        test_matches = set(split_by_match(clean(owner), seed=args.seed)[2]['match'].unique())
        print(f'Ablation ohne die {len(test_matches)} finalen Testpartien (Split wie train_mirror.py, Seed {args.seed}).')
        owner = owner[~owner['match'].isin(test_matches)].reset_index(drop=True)
        bots = None
        if any(VARIANTS[v][2] is not None for v in names):
            bots, why = load_bots(args.bot_data)
            if bots is not None:
                bots = bots[~bots['match'].isin(test_matches)]
            if bots is None:
                skipped = [v for v in names if VARIANTS[v][2] is not None]
                print(f'Hinweis: {why} – Varianten {", ".join(skipped)} werden übersprungen. Soldat-Daten erzeugen mit: '
                      f'python ml/scripts/generate_bot_data.py --matches 40 --out data/bot_recordings')
                names = [v for v in names if v not in skipped]
        aug = None
        if any(VARIANTS[v][1] for v in names):
            print(f'Spiegle {owner["match"].nunique()} Partien (3 Varianten je Partie) ...')
            with Simulator() as sim:
                aug = mirrored_owner_rows(recs, owner, sim)
        rows = []
        for v in names:
            desc, use_aug, bot_w, params = VARIANTS[v]
            print(f'Variante {v} ({desc}): {args.k}-fache Kreuzvalidierung ...', flush=True)
            res = cross_validate(owner, aug if use_aug else None, bots if bot_w is not None else None,
                                 bot_weight=bot_w or 0.0, params={**base, **params}, k=args.k,
                                 min_rows=args.min_rows, seed=args.seed)
            s = summarize(res)
            rows.append({'variant': v, 'macro_f1_mean': s['macro_f1'][0], 'macro_f1_std': s['macro_f1'][1],
                         'accuracy_mean': s['accuracy'][0], 'balanced_accuracy_mean': s['balanced_accuracy'][0],
                         'fire_f1_mean': s['fire_f1'][0]})
    except ValueError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    except RuntimeError as err:
        print(f'Fehler beim Spiegeln (Headless-Runner): {err}', file=sys.stderr)
        return 1

    table = pd.DataFrame(rows, columns=COLUMNS)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    table.to_csv(out, index=False)
    print(f'\n{"Variante":<15} {"Macro-F1":>17} {"Genauigkeit":>12} {"Bal. Acc.":>10} {"F1 Feuern":>10}')
    for r in rows:
        print(f'{r["variant"]:<15} {r["macro_f1_mean"]:>8.3f} ± {r["macro_f1_std"]:.3f} {r["accuracy_mean"]:>12.3f} '
              f'{r["balanced_accuracy_mean"]:>10.3f} {r["fire_f1_mean"]:>10.3f}')
    print(f'Ergebnis gespeichert: {out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
