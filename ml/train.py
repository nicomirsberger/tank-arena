"""
CRISP-DM phases "Data Understanding", "Data Preparation", "Modeling" and
(offline) "Evaluation" for the Tank Arena AI bot.

Behaviour cloning: learn the mapping   game situation (31 features) -> keys (5 labels)
from recorded games of the rule-based expert. This is a multi-label
classification problem (several keys can be pressed at once).

Usage:
    python ml/train.py                              # expert data only
    python ml/train.py --data ml/data/expert.csv ml/data/dagger.csv --tag dagger

Outputs:
    ml/models/model.json            exported MLP, loaded by server/bots/mlBot.js
    ml/results/metrics_<tag>.json   offline metrics of all models
    ml/results/*.png                plots for the documentation
"""
import argparse
import json
import time
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.metrics import f1_score, hamming_loss, precision_score, recall_score
from sklearn.multioutput import MultiOutputClassifier
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier

ROOT = Path(__file__).resolve().parent
LABELS = ["key_left", "key_right", "key_up", "key_down", "key_fire"]
META = ["match", "tank", "time", "mode", "expert_state"]
SEED = 42


def load(paths):
    frames = []
    for i, p in enumerate(paths):
        df = pd.read_csv(p)
        df["source"] = Path(p).stem
        # keep match ids unique across files
        df["match"] = df["match"].astype(str) + "_" + str(i)
        frames.append(df)
    return pd.concat(frames, ignore_index=True)


def data_understanding(df, features, out, tag):
    """Descriptive statistics + plots (CRISP-DM: Data Understanding)."""
    summary = {
        "rows": int(len(df)),
        "matches": int(df["match"].nunique()),
        "features": len(features),
        "label_rate": {k: round(float(df[k].mean()), 4) for k in LABELS},
        "expert_state_share": {k: round(float(v), 4) for k, v in df["expert_state"].value_counts(normalize=True).items()},
        "missing_values": int(df[features + LABELS].isna().sum().sum()),
        "duplicate_rows": int(df.duplicated(subset=features + LABELS).sum()),
    }
    fig, ax = plt.subplots(1, 2, figsize=(11, 3.6))
    ax[0].bar([k.replace("key_", "") for k in LABELS], [summary["label_rate"][k] for k in LABELS], color="#4d84ff")
    ax[0].set_title("How often is each key pressed?")
    ax[0].set_ylabel("share of samples")
    states = summary["expert_state_share"]
    ax[1].bar(list(states.keys()), list(states.values()), color="#35d07f")
    ax[1].set_title("Expert state distribution")
    for a in ax:
        a.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(out / f"data_overview_{tag}.png", dpi=130)
    plt.close(fig)
    return summary


def split_by_match(df, seed=SEED):
    """Train/validation/test split on whole matches -> no leakage between
    consecutive, almost identical ticks of the same match."""
    rng = np.random.default_rng(seed)
    matches = np.array(df["match"].unique(), dtype=object)
    rng.shuffle(matches)
    n = len(matches)
    tr, va = matches[: int(n * 0.7)], matches[int(n * 0.7): int(n * 0.85)]
    m = df["match"]
    return df[m.isin(tr)], df[m.isin(va)], df[~m.isin(tr) & ~m.isin(va)]


def scores(y_true, y_pred):
    return {
        "f1_per_key": dict(zip(LABELS, np.round(f1_score(y_true, y_pred, average=None, zero_division=0), 4).tolist())),
        "precision_macro": round(float(precision_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "recall_macro": round(float(recall_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "f1_macro": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "exact_match": round(float((y_true == y_pred).all(axis=1).mean()), 4),
        "hamming_loss": round(float(hamming_loss(y_true, y_pred)), 4),
    }


def tune_thresholds(probs, y):
    """Per key, pick the decision threshold that maximises F1 on validation data."""
    th = []
    for k in range(y.shape[1]):
        best = max(np.arange(0.2, 0.81, 0.05), key=lambda t: f1_score(y[:, k], probs[:, k] >= t, zero_division=0))
        th.append(round(float(best), 2))
    return th


def export_mlp(mlp, scaler, features, thresholds, path, info):
    acts = [mlp.activation] * (len(mlp.coefs_) - 1) + ["logistic"]
    model = {
        "type": "mlp",
        "framework": "scikit-learn",
        "feature_names": features,
        "labels": LABELS,
        "scaler": {"mean": scaler.mean_.round(6).tolist(), "scale": scaler.scale_.round(6).tolist()},
        "layers": [
            {"W": W.round(5).tolist(), "b": b.round(5).tolist(), "activation": a}
            for W, b, a in zip(mlp.coefs_, mlp.intercepts_, acts)
        ],
        "thresholds": thresholds,
        "info": info,
    }
    path.write_text(json.dumps(model, separators=(",", ":")))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", nargs="+", default=[str(ROOT / "data" / "expert.csv")])
    ap.add_argument("--tag", default="expert")
    ap.add_argument("--max-train", type=int, default=250_000, help="subsample the training set for speed")
    ap.add_argument("--hidden", default="64,64")
    args = ap.parse_args()

    res = ROOT / "results"
    res.mkdir(exist_ok=True)
    (ROOT / "models").mkdir(exist_ok=True)

    df = load(args.data)
    features = [c for c in df.columns if c not in META + LABELS + ["source"]]
    print(f"Loaded {len(df):,} rows, {len(features)} features")
    summary = data_understanding(df, features, res, args.tag)

    # ---- Data preparation
    df = df.drop_duplicates(subset=features + LABELS)
    train, val, test = split_by_match(df)
    if len(train) > args.max_train:
        train = train.sample(args.max_train, random_state=SEED)
    Xtr, Xva, Xte = (d[features].to_numpy(np.float32) for d in (train, val, test))
    ytr, yva, yte = (d[LABELS].to_numpy(np.int8) for d in (train, val, test))
    scaler = StandardScaler().fit(Xtr)
    scaler.scale_[scaler.scale_ < 1e-6] = 1.0  # constant features
    Xtr_s, Xva_s, Xte_s = (scaler.transform(x) for x in (Xtr, Xva, Xte))
    print(f"Split: train {len(train):,} / val {len(val):,} / test {len(test):,} rows")

    results = {"data": summary, "split": {"train": len(train), "val": len(val), "test": len(test)}, "models": {}}

    # ---- Modeling: baseline, interpretable model, neural network
    base = MultiOutputClassifier(DummyClassifier(strategy="most_frequent")).fit(Xtr, ytr)
    results["models"]["baseline_majority"] = scores(yte, base.predict(Xte))

    t0 = time.time()
    tree = DecisionTreeClassifier(max_depth=14, min_samples_leaf=20, random_state=SEED).fit(Xtr, ytr)
    results["models"]["decision_tree"] = {**scores(yte, tree.predict(Xte)), "train_seconds": round(time.time() - t0, 1)}

    hidden = tuple(int(h) for h in args.hidden.split(","))
    t0 = time.time()
    mlp = MLPClassifier(hidden_layer_sizes=hidden, activation="relu", alpha=1e-4, batch_size=512,
                        learning_rate_init=1e-3, max_iter=60, early_stopping=True, n_iter_no_change=6,
                        random_state=SEED).fit(Xtr_s, ytr)
    train_s = round(time.time() - t0, 1)
    thresholds = tune_thresholds(mlp.predict_proba(Xva_s), yva)
    probs = mlp.predict_proba(Xte_s)
    pred = (probs >= np.array(thresholds)).astype(np.int8)
    results["models"]["mlp"] = {**scores(yte, pred), "train_seconds": train_s, "epochs": mlp.n_iter_,
                                "hidden_layers": list(hidden), "thresholds": thresholds}
    for name, r in results["models"].items():
        print(f"  {name:18s} macro-F1 {r['f1_macro']:.3f}  exact {r['exact_match']:.3f}  per key {r['f1_per_key']}")

    # ---- Plots
    fig, ax = plt.subplots(figsize=(7.5, 3.6))
    names = list(results["models"].keys())
    w = 0.8 / len(names)
    for i, n in enumerate(names):
        ax.bar(np.arange(len(LABELS)) + i * w, list(results["models"][n]["f1_per_key"].values()), w, label=n)
    ax.set_xticks(np.arange(len(LABELS)) + w * (len(names) - 1) / 2, [k.replace("key_", "") for k in LABELS])
    ax.set_ylabel("F1 score (test set)")
    ax.set_ylim(0, 1)
    ax.legend(frameon=False, fontsize=8)
    ax.spines[["top", "right"]].set_visible(False)
    ax.set_title(f"Offline evaluation per key ({args.tag})")
    fig.tight_layout()
    fig.savefig(res / f"f1_per_key_{args.tag}.png", dpi=130)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(6, 3.2))
    ax.plot(mlp.loss_curve_, label="training loss")
    if getattr(mlp, "validation_scores_", None):
        ax2 = ax.twinx()
        ax2.plot(mlp.validation_scores_, color="#ff9a2e", label="validation accuracy")
        ax2.set_ylabel("validation accuracy")
    ax.set_xlabel("epoch")
    ax.set_ylabel("log loss")
    ax.set_title(f"MLP training curve ({args.tag})")
    fig.tight_layout()
    fig.savefig(res / f"training_curve_{args.tag}.png", dpi=130)
    plt.close(fig)

    imp = pd.Series(tree.feature_importances_, index=features).sort_values(ascending=True).tail(12)
    fig, ax = plt.subplots(figsize=(6, 4))
    ax.barh(imp.index, imp.values, color="#a66bff")
    ax.set_title("Most important features (decision tree)")
    ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(res / f"feature_importance_{args.tag}.png", dpi=130)
    plt.close(fig)
    results["feature_importance_tree"] = {k: round(float(v), 4) for k, v in imp.sort_values(ascending=False).items()}

    # ---- Export for deployment
    model_path = ROOT / "models" / f"model_{args.tag}.json"
    export_mlp(mlp, scaler, features, thresholds, model_path,
               {"tag": args.tag, "data": [Path(p).name for p in args.data], "test_f1_macro": results["models"]["mlp"]["f1_macro"]})
    (ROOT / "models" / "model.json").write_text(model_path.read_text())
    (res / f"metrics_{args.tag}.json").write_text(json.dumps(results, indent=2))
    print(f"Exported {model_path.relative_to(ROOT.parent)} (also as ml/models/model.json)")


if __name__ == "__main__":
    main()
