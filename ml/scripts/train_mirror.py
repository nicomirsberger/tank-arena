#!/usr/bin/env python3
"""Trainiert den Mirror-Bot aus allen Partien von Menschen (oder mit --owner nur aus denen eines Spielers)."""
import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import ACTION_LABELS, MODELS_DIR, OWNER_NAME, RECORDINGS_DIR  # noqa: E402
from tankml.export import export_mlp  # noqa: E402
from tankml.io import load_all  # noqa: E402
from tankml.model import baseline_majority, evaluate_classifier, train_mlp  # noqa: E402
from tankml.augment import mirrored_owner_rows  # noqa: E402
from tankml.prepare import bot_rows, build_dataset, check_same_features, select_owner  # noqa: E402
from tankml.sim import Simulator  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--owner', default=None,
                    help='nur Partien dieses Spielers verwenden (Standard: alle Menschen, z. B. --owner %s)' % OWNER_NAME)
    ap.add_argument('--with-bots', action='store_true', help='Soldat-Bot-Zeilen aus den Aufzeichnungen mit kleinem Gewicht beimischen')
    ap.add_argument('--bot-weight', type=float, default=0.3)
    ap.add_argument('--data', default=str(RECORDINGS_DIR), help='Ordner mit Aufzeichnungen')
    ap.add_argument('--out', default=str(MODELS_DIR / 'mirror.json'))
    ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--no-mirror', action='store_true',
                    help='Aufzeichnungen nicht spiegeln (Standard: links/rechts, oben/unten und 180° gespiegelt dazunehmen)')
    args = ap.parse_args()

    try:
        recs, df = load_all(args.data)
        if not recs:
            raise ValueError(f'Keine Aufzeichnungen (*.jsonl) in {args.data} gefunden.')
        check_same_features(recs)
        owner = select_owner(df, args.owner)
        players = owner.groupby('name')['match'].nunique().to_dict()
        print('Trainingsdaten von: ' + ', '.join(f'{n} ({k} Partien)' for n, k in sorted(players.items())))
        bots = bot_rows(df) if args.with_bots else None   # nur Soldat-Bots, nie andere Menschen
        aug = None
        if not args.no_mirror:
            print(f'Spiegle {owner["match"].nunique()} Partien (3 Varianten je Partie) ...')
            with Simulator() as sim:
                aug = mirrored_owner_rows(recs, owner, sim)
        ds = build_dataset(owner, bots, bot_weight=args.bot_weight, seed=args.seed, df_aug=aug)
    except ValueError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    except RuntimeError as err:
        print(f'Fehler beim Spiegeln (Headless-Runner): {err}', file=sys.stderr)
        return 1

    clf = train_mlp(ds, seed=args.seed)
    val, test = evaluate_classifier(clf, ds.X_val, ds.y_val), evaluate_classifier(clf, ds.X_test, ds.y_test)
    base = baseline_majority(ds.y_train, ds.y_test)
    if aug is not None:
        print('Trainingsbeispiele enthalten die gespiegelten Varianten der Trainings-Partien; '
              'Validierung und Test sind nur echte Partien.')
    print(f'Trainingsbeispiele: {len(ds.y_train)}, Validierung: {len(ds.y_val)}, Test: {len(ds.y_test)}')
    print(f'Genauigkeit Validierung: {val["accuracy"]:.3f}')
    print(f'Genauigkeit Test: {test["accuracy"]:.3f} (Top-3: {test["top3"]:.3f})')
    print(f'Basislinie (häufigste Aktion "{ACTION_LABELS[int(max(set(ds.y_train), key=list(ds.y_train).count))]}"): {base:.3f}')
    meta = {'name': 'mirror', 'trainedAt': datetime.now(timezone.utc).isoformat(), 'owner': args.owner or 'alle Menschen',
            'players': sorted(players),
            'samples': int(len(ds.y_train)), 'valAccuracy': val['accuracy'], 'testAccuracy': test['accuracy'],
            'testTop3': test['top3'], 'baseline': base, 'withBots': bool(args.with_bots),
            'mirrored': not args.no_mirror}
    export_mlp(clf, ds.features, ds.mean, ds.std, args.out, meta, features_version=recs[0].header.get('featuresVersion', 1))
    print(f'Modell gespeichert: {args.out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
