"""Charts for the online evaluation (tournament results of ml/evaluate.js)."""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

RES = Path(__file__).resolve().parent / "results"
runs = {tag: json.loads((RES / f"evaluation_{tag}.json").read_text())
        for tag in ("expert", "dagger") if (RES / f"evaluation_{tag}.json").exists()}

labels = [f"{p['a']}\nvs {p['b']}" for p in next(iter(runs.values()))["pairings"]]
x = np.arange(len(labels))
w = 0.8 / len(runs)
colors = {"expert": "#4d84ff", "dagger": "#ff9a2e"}
fig, ax = plt.subplots(figsize=(9, 3.8))
for i, (tag, r) in enumerate(runs.items()):
    rates = [p["winRateA"] for p in r["pairings"]]
    bars = ax.bar(x + i * w, rates, w, label=f"ML model: {tag}", color=colors[tag])
    ax.bar_label(bars, labels=[f"{v:.0%}" for v in rates], fontsize=7, padding=2)
ax.axhline(0.5, color="#888", lw=0.8, ls="--")
ax.set_xticks(x + w * (len(runs) - 1) / 2, labels, fontsize=8)
ax.set_ylim(0, 1.1)
ax.set_ylabel("win rate of left bot")
ax.set_title(f"Tournament: {runs[next(iter(runs))]['matchesPerPairing']} duels per pairing (first to 5 kills)")
ax.legend(frameon=False, fontsize=8, loc="lower left")
ax.spines[["top", "right"]].set_visible(False)
fig.tight_layout()
fig.savefig(RES / "tournament_win_rates.png", dpi=130)
print("Saved ml/results/tournament_win_rates.png")
