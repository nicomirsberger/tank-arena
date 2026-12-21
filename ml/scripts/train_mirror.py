#!/usr/bin/env python3
"""Trainiert den Mirror-Bot aus allen Partien von Menschen (oder mit --owner nur aus denen eines Spielers).

Neben dem Modell schreibt das Skript ``mirror_metrics.json`` (Kennzahlen auf den Testpartien, mit --cv auch die
Kreuzvalidierung nach Partie) in denselben Ordner. Mit --tune werden die Hyperparameter per Kreuzvalidierung
gesucht (``mirror_tuning.csv``) und die beste Kombination wird trainiert und exportiert.
"""
import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tankml.config import ACTION_LABELS, MODELS_DIR, OWNER_NAME, RECORDINGS_DIR, SEED  # noqa: E402
from tankml.cv import cross_validate, grid_search, summarize  # noqa: E402
from tankml.export import export_mlp  # noqa: E402
from tankml.io import load_all  # noqa: E402
from tankml.metrics import classification_metrics, to_json  # noqa: E402
from tankml.model import baseline_majority, evaluate_classifier, train_mlp  # noqa: E402
from tankml.augment import mirrored_owner_rows  # noqa: E402
from tankml.prepare import bot_rows, build_dataset, check_same_features, clean, select_owner, split_by_match  # noqa: E402
from tankml.sim import Simulator  # noqa: E402

# Hyperparameter-Suche: 4 x 3 x 3 = 36 Kombinationen (je k Folds); --grid-small: 2 x 2 x 2 = 8
GRID = {'alpha': [0.3, 1.0, 3.0, 10.0], 'hidden': [(32,), (64, 64), (128, 64)], 'class_weight_power': [0.0, 0.5, 1.0]}
GRID_SMALL = {'alpha': [1.0, 3.0], 'hidden': [(32,), (64, 64)], 'class_weight_power': [0.0, 0.5]}

TABLE = [('Genauigkeit', 'accuracy'), ('Balanced Accuracy', 'balanced_accuracy'), ('Macro-F1', 'macro_f1'),
         ('Weighted-F1', 'weighted_f1'), ('F1 Drehen', 'turn_f1'), ('F1 Fahren', 'move_f1'),
         ('F1 Feuern', 'fire_f1'), ('Log-Loss', 'log_loss'), ('Top-3', 'top3')]


def print_table(test, cv, used_for_selection=False):
    """Kennzahlen als Tabelle: Testpartien und Kreuzvalidierung (Mittel ± Std).

    Nach --tune wurde mit der CV die beste Kombination ausgewählt; ihr Wert ist dadurch leicht optimistisch.
    Ehrlich unabhängig sind dann nur die Testkennzahlen."""
    head = 'CV (zur Auswahl genutzt)' if used_for_selection else 'Kreuzvalidierung'
    print(f'{"Kennzahl":<18} {"Test":>7}   {head:>24}')
    for label, key in TABLE:
        cv_txt = f'{cv[key][0]:.3f} ± {cv[key][1]:.3f}' if cv else '–'
        print(f'{label:<18} {test[key]:>7.3f}   {cv_txt:>24}')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--owner', default=None,
                    help='nur Partien dieses Spielers verwenden (Standard: alle Menschen, z. B. --owner %s)' % OWNER_NAME)
    ap.add_argument('--with-bots', action='store_true', help='Soldat-Bot-Zeilen aus den Aufzeichnungen mit kleinem Gewicht beimischen')
    ap.add_argument('--bot-weight', type=float, default=0.3)
    ap.add_argument('--data', default=str(RECORDINGS_DIR), help='Ordner mit Aufzeichnungen')
    ap.add_argument('--out', default=str(MODELS_DIR / 'mirror.json'),
                    help='Modelldatei; mirror_metrics.json und mirror_tuning.csv landen im selben Ordner')
    ap.add_argument('--seed', type=int, default=SEED)
    ap.add_argument('--no-mirror', action='store_true',
                    help='Aufzeichnungen nicht spiegeln (Standard: links/rechts, oben/unten und 180° gespiegelt dazunehmen)')
    ap.add_argument('--cv', action='store_true', help='zusätzlich Kreuzvalidierung nach Partie (k Folds)')
    ap.add_argument('--tune', action='store_true',
                    help='Hyperparameter per Kreuzvalidierung suchen (36 Kombinationen) und die beste trainieren')
    ap.add_argument('--grid-small', action='store_true', help='mit --tune nur 8 Kombinationen (schneller)')
    ap.add_argument('--k', type=int, default=5, help='Anzahl Folds der Kreuzvalidierung (Standard 5)')
    ap.add_argument('--min-rows', type=int, default=50, help='kleinere Partien sind nie Testpartie')
    ap.add_argument('--max-iter', type=int, default=None, help='Trainings-Epochen (Standard aus config.MLP_PARAMS)')
    args = ap.parse_args(argv)

    out = Path(args.out)
    base_params = {'max_iter': args.max_iter} if args.max_iter else {}
    bots = None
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
        # Finaler Split zuerst (gleiche Logik und Seed wie build_dataset): Suche und Kreuzvalidierung sehen die
        # Testpartien nie – weder als Test- noch als Trainingspartie. Sonst wären die Testkennzahlen geschönt.
        test_matches = sorted(split_by_match(clean(owner), seed=args.seed)[2]['match'].unique())
        dev = owner[~owner['match'].isin(test_matches)]
        dev_aug = aug[~aug['match'].isin(test_matches)] if aug is not None else None
        cv_bots = bots[~bots['match'].isin(test_matches)] if bots is not None else None   # Testpartien nie im CV
        cv_kw = dict(df_bots=cv_bots, bot_weight=args.bot_weight, k=args.k, min_rows=args.min_rows, seed=args.seed)
        params = dict(base_params)
        cv = None
        if args.tune:
            grid = GRID_SMALL if args.grid_small else GRID
            n = 1
            for v in grid.values():
                n *= len(v)
            print(f'Hyperparameter-Suche: {n} Kombinationen x {args.k} Folds (ohne die {len(test_matches)} Testpartien) ...')
            report = lambda i, total, row: print(  # noqa: E731
                f'  {i:>2}/{total}: {row["params"]} -> Macro-F1 {row["macro_f1_mean"]:.3f} ± {row["macro_f1_std"]:.3f}',
                flush=True)
            tuning = grid_search(dev, dev_aug, grid, params=base_params, on_result=report, **cv_kw)
            out.parent.mkdir(parents=True, exist_ok=True)
            tuning.drop(columns=['params', 'summary']).to_csv(out.parent / 'mirror_tuning.csv', index=False)
            print(f'Suchergebnisse gespeichert: {out.parent / "mirror_tuning.csv"}')
            params = {**base_params, **tuning.loc[0, 'params']}
            cv = tuning.loc[0, 'summary']
            print(f'Beste Kombination: {tuning.loc[0, "params"]} (CV-Macro-F1 {tuning.loc[0, "macro_f1_mean"]:.3f})')
        elif args.cv:
            print(f'Kreuzvalidierung nach Partie ({args.k} Folds, ohne die {len(test_matches)} Testpartien) ...')
            cv = summarize(cross_validate(dev, dev_aug, params=params, **cv_kw))
        ds = build_dataset(owner, bots, bot_weight=args.bot_weight, seed=args.seed, df_aug=aug)
    except ValueError as err:
        print(f'Fehler: {err}', file=sys.stderr)
        return 1
    except RuntimeError as err:
        print(f'Fehler beim Spiegeln (Headless-Runner): {err}', file=sys.stderr)
        return 1

    clf = train_mlp(ds, params=params, seed=args.seed)
    val = evaluate_classifier(clf, ds.X_val, ds.y_val)
    test = to_json(classification_metrics(ds.y_test, clf.predict_proba(ds.X_test), clf.classes_))
    base = baseline_majority(ds.y_train, ds.y_test)
    if aug is not None:
        print('Trainingsbeispiele enthalten die gespiegelten Varianten der Trainings-Partien; '
              'Validierung und Test sind nur echte Partien.')
    print(f'Trainingsbeispiele: {len(ds.y_train)}, Validierung: {len(ds.y_val)}, Test: {len(ds.y_test)}')
    print(f'Genauigkeit Validierung: {val["accuracy"]:.3f}')
    print_table(test, cv, used_for_selection=args.tune)
    print(f'Basislinie (häufigste Aktion "{ACTION_LABELS[int(max(set(ds.y_train), key=list(ds.y_train).count))]}"): {base:.3f}')
    hp = clf.hyperparams_
    meta = {'name': 'mirror', 'trainedAt': datetime.now(timezone.utc).isoformat(), 'owner': args.owner or 'alle Menschen',
            'players': sorted(players),
            'samples': int(len(ds.y_train)), 'valAccuracy': val['accuracy'], 'testAccuracy': test['accuracy'],
            'testTop3': test['top3'], 'testMacroF1': test['macro_f1'], 'testFireF1': test['fire_f1'],
            'baseline': base, 'withBots': bool(args.with_bots), 'mirrored': not args.no_mirror}
    if cv:
        meta.update(cvMacroF1=cv['macro_f1'][0], cvMacroF1Std=cv['macro_f1'][1], cvAccuracy=cv['accuracy'][0])
    export_mlp(clf, ds.features, ds.mean, ds.std, out, meta, features_version=recs[0].header.get('featuresVersion', 1))
    metrics = {'test': test, 'cv': {k: list(v) for k, v in cv.items()} if cv else None, 'baseline': base,
               'cv_used_for_selection': bool(args.tune), 'test_matches': test_matches,
               'params': {**hp, 'hidden': list(hp['hidden'])}, 'k': args.k if cv else None}
    (out.parent / 'mirror_metrics.json').write_text(json.dumps(metrics, indent=1, ensure_ascii=False), encoding='utf-8')
    print(f'Modell gespeichert: {out}')
    print(f'Kennzahlen gespeichert: {out.parent / "mirror_metrics.json"}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
