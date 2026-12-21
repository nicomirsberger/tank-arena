# Tank Arena

[Deutsch](README.md) · **English**

[![CI](https://github.com/nicomirsberger/tank-arena/actions/workflows/ci.yml/badge.svg)](https://github.com/nicomirsberger/tank-arena/actions/workflows/ci.yml)

A multiplayer tank game for the browser (2–8 players on the same Wi-Fi) with computer opponents
that have **learned** from human play. One Mac starts the server, everyone else opens the displayed
address in Safari or Chrome. The game is controlled with the keyboard only.

The core of the project is a data science part following **CRISP-DM**: matches are recorded, prepared in Python,
a **neural network** learns to play from them (bot **Mirror**, in-game “Spiegel”) and then keeps improving through
self-play (bot **Elite**). The finished weights run directly in the game.

> The game interface is in German; German labels are given in quotes where they matter.

---

## Quick start

**By double-click (recommended):** download the project as a ZIP, unpack it and double-click
**`Tank Arena starten.command`** in the folder. If needed, the script downloads Node.js into the game folder
(`.node`, nothing on the system changes), installs `ws` and opens the game in the browser.

> The first time, macOS may block the file: **System Settings → Privacy & Security →
> Open Anyway**. If macOS asks whether “node” may accept incoming connections: **Allow**.

**Windows:** install Node.js (≥ 18), then double-click **`Tank Arena starten.bat`**.

**From the terminal** (Node.js ≥ 18):

```bash
npm install
npm start          # shows e.g. http://192.168.178.23:3000 for the other players
```

The address for other players is also shown at the top right of the lobby (**Kopieren** = copy). To stop: close the terminal window or press **Ctrl + C**.

---

## The game in brief

| Action | Keys |
|---|---|
| Turn / drive | ← → ↑ ↓ or W A S D |
| Shoot | Space (hold = continuous fire) |
| Lay mine | ↓ + Space (with mine power-up) |
| Bot brain on/off | B |

- One hit destroys a tank; respawn after 3 s with 2 s of protection. Bullets bounce once (including onto yourself).
- Every match has a new, random, mirror-symmetric arena (1600 × 900).
- Power-ups: shield, rapid fire, speed, ricochet, mines, stealth.
- Modes: **free-for-all**, **2 teams**, **survival** (all humans against ever stronger bot waves, 3 lives).
- Win by kills (5–30) or time limit (3–10 min).

### Bots

| Level | Type | Behaviour |
|---|---|---|
| **Rookie** | rules | reacts slowly, aims inaccurately |
| **Soldier** (“Soldat”) | rules | reacts quickly, aims accurately, dodges, uses ricochets and power-ups |
| **Mirror** (“Spiegel”) | neural network | imitates how humans play (imitation learning) |
| **Elite** | neural network | starts from the Mirror and keeps learning from its own matches |
| **Adaptive** (“Adaptiv”) | mix | checks the score every 30 s and moves one level up/down when humans or bots lead by 2 kills |

All bots only see what a human could see and control their tank with the same five keys.
Mirror and Elite can only be selected in the lobby once `models/mirror.json` or `models/elite.json` exist.
With **B** the game shows above each bot the pressed keys, the network's confidence and its strategy;
for model bots (Mirror, Elite) also the **three most important factors** behind the current decision
(gradient × input, grouped: enemy in line of fire, wall distance, bullet nearby, …; mines are not a feature).

### Replays and spectator mode

- **Replays:** <http://localhost:3000/replay> (link in the lobby) plays back matches from `data/recordings/` and `data/replays/` –
  play/pause, speed 0.5–4×, timeline. Comparison replays of two bots are created by
  `python ml/scripts/record_showcase.py --a mirror --b elite` (`--a`/`--b`: level `rookie`, `soldier`,
  `adaptive`, `mirror`, `elite` or path to a model JSON; output in `data/replays/`).
  > Note: recordings contain player names and can be fetched by anyone on the network via `/api/recordings`.
- **Spectator mode:** lobby switch **“Nur zuschauen”** (spectate only) – the bots play against each other without humans (not in survival mode).

---

## Machine learning following CRISP-DM

All learning runs in **Python** (numpy, pandas, scikit-learn, matplotlib). Node.js only simulates the game and
finally computes the forward pass of the finished network in plain JavaScript (`server/bots/policies/mlp.js`).
Python and the game are connected through the **headless runner** (`server/headless/runner.js`): it plays matches without
networking much faster than real time and is controlled via JSON lines over stdin/stdout.

```
 Game (Node)                        Python (ml/)                               Game (Node)
 play match ──► data/recordings ──► prepare ──► train MLP ──► models/*.json ──► bot plays
                    *.jsonl          (tankml)   (scikit-learn)                  (mlp.js)
                                          ▲            │
                                          └─ self-play ◄┘  (headless runner, Elite only)
```

The notebooks in `ml/notebooks/` cover the six phases; the logic lives in the library `ml/tankml/`.
**Executed versions with all results and charts** (computed on the real recordings) are in [`docs/notebooks/`](docs/notebooks/)
as HTML – open them in a browser, nothing to install. The `.ipynb` files in the repo are deliberately kept without outputs.

### 1. Business Understanding (`01_business_understanding.ipynb`)

The goal is learned opponents that behave like humans (Mirror) or are stronger than the rule bots (Elite).
Success criteria, fixed **before** training:

| Bot | Criterion |
|---|---|
| Mirror | predicts ≥ **60 %** of human actions correctly on unseen test matches |
| Elite | wins ≥ **60 %** of duels against the Soldier **and** ≥ 60 % against the Mirror |

These are targets, not tuning knobs: if one is missed, that is reported, the evaluation is not adjusted.
For comparison: 18 actions, guessing would give about 5 %; the real bar is the baseline “always the most frequent action” (about 30 %, usually “forward”).

In addition to accuracy, the **macro F1** is reported (mean of the F1 scores over the actions). Reason: the classes
are strongly imbalanced – “fire” occurs in only about 5 % of moves. A network that never shoots still reaches high
accuracy; macro F1 and the **F1 for fire** reveal this. Model selection is therefore based on macro F1.

### 2. Data Understanding (`02_data_understanding.ipynb`)

With the lobby switch **“Spiel aufzeichnen”** (record match, on by default) every match is saved as
`data/recordings/YYYY-MM-DD_HH-MM-SS_<mode>.jsonl`: a header line (map, feature names, version),
a game state 10 times per second and **one sample line per tank** with feature vector and pressed keys,
plus events (shot, hit, kill) and the result. The notebook shows the action distribution,
position heatmaps and differences between humans and bots.

**Data available:** 14 recorded matches of humans (players: Nico, Tester, Gast), about 14 000 rows after cleaning.
In addition, 40 bot matches in `data/bot_recordings/` (Soldier practice data, used only for the ablation study).

> `data/recordings/` is the training data and cannot be regenerated: **do not delete**. `data/` is not in Git.

**Features (68, `server/bots/features.js`)** – everything relative to the own tank and scaled to about [-1, 1]:

| Group | Content |
|---|---|
| Own tank (13) | position, heading (cos/sin), protection, active power-ups, weapon ready, bullets available |
| 2 nearest enemies (7 each) | direction, distance, clear line of fire, aiming at me, shield, present |
| 8 wall rays | distance to the nearest wall in 8 directions |
| 3 nearest bullets (6 each) | relative position and velocity, dangerous, present |
| Power-up (10) | direction, distance, type |
| Previous keys (5) | `prev_left`, `prev_right`, `prev_forward`, `prev_back`, `prev_fire` (about 0.1 s earlier) |

The previous keys are the strongest single cue, because humans hold keys down.
If the feature list changes, `FEATURES_VERSION` is increased; older recordings are recomputed automatically on load
(copies in `data/cache/`), and the game rejects models with an old version.

**Target:** one of **18 actions** = turn (none/left/right) × move (none/forward/back) × fire (yes/no),
index `turn*6 + move*2 + fire`.

### 3. Data Preparation (`03_data_preparation.ipynb`, `tankml/prepare.py`, `tankml/augment.py`)

- **Selection:** by default **all matches of humans** count; with `--owner "Name"` only those of one player. Bot rows never (except optionally `--with-bots`, Soldier only, weight 0.3).
- **Alignment:** a sample line is written *after* the key press – a shot would already show in the features (“weapon reloading”). Therefore each action is paired with the state of the *previous* line, just as the bot decides before its action in the game.
- **Cleaning:** dead and spawn-protected rows removed, idle stretches over 2 s shortened to 0.5 s, NaN removed, constant features dropped.
- **Split by match** (70 / 10 / 20 % train / val / test), never within a match – otherwise neighbouring, nearly identical rows would end up in both training and test.
- **Augmentation by mirroring:** the arena is symmetric, so every training match is mirrored left/right, top/bottom and rotated by 180° (×4 data). The game recomputes the features for this, left/right turns are swapped. Validation and test remain real matches.
- **Standardisation** with mean and standard deviation of the training data; both are stored in the model.

| Part | Size |
|---|---|
| Training | 50 796 samples (incl. mirrored copies) |
| Validation | 596 rows |
| Test (final, never used for selection) | 3 matches, 751 rows |

### 4. Modeling (`04_modeling.ipynb`, `tankml/model.py`, `tankml/selfplay.py`)

**The network** is a multi-layer perceptron (scikit-learn `MLPClassifier`):

```
68 features ─► 64 ReLU ─► 64 ReLU ─► 18 softmax  (probability per action)
```

Trained with Adam and cross-entropy. All hyperparameters are defined centrally in `ml/tankml/config.py`
(`MLP_PARAMS`, `SELFPLAY_PARAMS`, `SEED`) and are stored in the model under `meta.hyperparams`.
The **L2 regularisation `alpha = 3`** is crucial: without it the network
memorises the few matches and performs worse than the baseline on new matches (hyperparameter search, (64, 64), p 0.5: alpha 0.3 → macro F1 0.292, 1 → 0.364, 3 → 0.374, 10 → 0.300).
In the game the action is **sampled from the softmax distribution** (temperature 1) instead of taking the most likely one –
otherwise the bot would never shoot, because “fire” is almost never the most frequent action.

**Mirror = imitation learning (behavioural cloning):** supervised learning “state → human action”.

**Class weights:** each row additionally gets the weight (n / (k · n_c))^p with `class_weight_power` p (n rows, k classes, n_c rows of its own action): 0 = no weights, 1 = fully balanced, rare actions such as fire count more.
Without weights (p = 0) the network never predicted “fire” (accuracy ~0.64, but macro F1 ~0.30, F1 fire 0).

**Hyperparameter search** (`train_mirror.py --tune --cv`): 36 combinations, 5-fold cross-validation **by match**,
excluding the final test matches (result in `models/mirror_tuning.csv`):

| Hyperparameter | Values | chosen |
|---|---|---|
| `alpha` | 0.3 · 1 · 3 · 10 | **3** |
| `hidden` | (32,) · (64, 64) · (128, 64) | **(64, 64)** |
| `class_weight_power` | 0 · 0.5 · 1 | **0.5** |

Best combination: CV macro F1 **0.374 ± 0.034** (used for selection, hence slightly optimistic); without class weights at most 0.331.

**Ablation study** (`ml/scripts/ablation.py`, 5-fold CV without test matches, `models/ablation.csv`) – what does each ingredient contribute?

| Variant | Macro F1 | Accuracy | Bal. acc. | F1 fire |
|---|---|---|---|---|
| no augmentation | 0.289 ± 0.023 | 0.644 | 0.285 | 0.000 |
| + mirroring | 0.302 ± 0.025 | 0.645 | 0.295 | 0.000 |
| + Soldier data 0.1 | 0.272 ± 0.016 | 0.643 | 0.274 | 0.000 |
| + Soldier data 0.3 | 0.268 ± 0.016 | 0.641 | 0.274 | 0.000 |
| **+ half class weights (chosen)** | **0.374 ± 0.034** | 0.632 | 0.378 | 0.164 |
| + full class weights | 0.299 ± 0.019 | 0.491 | 0.428 | 0.236 |

Conclusion: mirroring helps slightly (within the spread), Soldier data hurts (bots play differently from humans) and
is therefore not used. Half class weights are the best trade-off: full weights hit “fire” more often,
but cost too much accuracy on the other actions.

**Learning curve** (notebook 04, `models/learning_curve.csv`): macro F1 for a growing share of the training matches.

| Share of training matches | Matches (avg) | Macro-F1 (CV) | Accuracy |
|---|---|---|---|
| 25 % | 2.6 | 0.307 ± 0.039 | 0.594 |
| 50 % | 4.6 | 0.345 ± 0.020 | 0.622 |
| 75 % | 7.0 | 0.361 ± 0.024 | 0.634 |
| 100 % | 9.0 | 0.374 ± 0.032 | 0.632 |

The curve is still rising at the end, but the gains shrink (+0.038 / +0.016 / +0.013; the last step lies within the spread):
**more human matches should keep improving the Mirror, though probably in small steps.**
That is the most effective next step; more bot data does not help (ablation).

**Elite = weighted imitation learning from self-play.** It starts from the Mirror, then in each round:

1. **Play:** 200 duels of 60 s against Rookie, Soldier, Mirror and the current Elite in rotation (headless runner, parallel).
2. **Score:** each move at time *t* gets `G = Σ s · 0.5^((tₑ − t) / 1 s)` over its own events in the next 3 s
   (kill s = +1, own death s = −1).
3. **Weight:** `w = clip(exp((G − Ḡ) / 0.5), 0, 20)` – moves before a kill count more, moves before a death less.
4. **Retrain:** human moves (weight 1) + the weighted self-play moves of the last 3 rounds (50 % of the total weight).
   The human data keeps the bot from drifting too far from sensible play. Candidates are trained **without class weights**:
   with weights they shot about 60 times per match – more than the allowed band (see below) of at most about 42 shots per
   60 s match (3 × human ≈ 14/min) – and were all rejected.
5. **Check (gate):** 40 fixed test matches against Soldier and Mirror (always the same seeds, never in training). A candidate is accepted only
   if it is **at least as good** as the current Elite, **shoots 0.5 to 3 times as often** as humans
   and **drives at least half as far** as the Mirror. The last rule prevents the dead end “stand still and
   fire continuously” that an earlier version (evolution of the weights) had fallen into.

### 5. Evaluation (`05_evaluation.ipynb`, `tankml/evaluate.py`, `tankml/metrics.py`, `tankml/elo.py`)

**Mirror on 3 unseen test matches** (`models/mirror_metrics.json`) and, for comparison, the cross-validation. With only 3 test matches
(751 moves) the test score is uncertain; that it lies above the CV score is chance in the choice of matches, not a real improvement.

| Metric | Test (3 matches) | CV (5 folds, used for selection) |
|---|---|---|
| Accuracy | 0.585 | 0.632 ± 0.015 |
| Balanced accuracy | 0.457 | 0.378 ± 0.030 |
| **Macro F1** | **0.403** | 0.374 ± 0.034 |
| Weighted F1 | 0.592 | – |
| F1 turn | 0.740 | – |
| F1 move | 0.867 | – |
| F1 fire | 0.352 | 0.164 ± 0.035 |
| Top-3 accuracy | 0.872 | 0.915 ± 0.009 |
| Log loss | 1.254 | – |
| Baseline (always “forward”) | 0.292 | – |

Macro F1 follows the scikit-learn default: mean over the actions that occur in the test set or are predicted; the per-action
table and the confusion matrix cover all 18 actions (`labels=range(18)`, `zero_division=0`).
F1 turn/move/fire evaluate the three sub-decisions separately.

**Check against phase 1 (Mirror):** the criterion “≥ 60 % accuracy” is **narrowly missed with 0.585**. This is a deliberate
trade-off: the earlier model without class weights reached ~0.64 accuracy but never predicted “fire” (F1 fire 0,
macro F1 ~0.30) and only shot in the game because actions are sampled from the distribution. With half class weights accuracy drops
slightly, while macro F1 (0.403) and F1 fire (0.352) rise clearly, and the bot stays well above the baseline (0.292).
In the self-play bench the tuned Mirror reaches a point rate of 24 % against the Soldier (win = 1, draw = ½; previously 6 %);
actual wins are rarer (tournament below: 1 of 20 duels). Accuracy alone is misleading with imbalanced classes.

**Elite:** tournament of all levels against each other, win rates with 95 % confidence interval (Wilson), progress per training round (`models/elite_history.csv`).

Progress of the latest training run (`models/elite_history.csv`, 80 bench matches each; values = point rate, win = 1, draw = ½):

| Round | vs Soldier | vs Mirror | K/D | Shots/match | Distance/match | Gate |
|---|---|---|---|---|---|---|
| 0 (start = Mirror) | 24 % | 44 % | 0.21 | 37 | 4517 px | – |
| 1–8 | 4–15 % | 35–46 % | 0.08–0.15 | 30–42 | 4790–5400 px | rejected |
| 9 | 18 % | 51 % | 0.20 | 41 | 4901 px | **accepted** |
| 10 | 13 % | 39 % | 0.11 | 35 | 4955 px | rejected |

**Check against phase 1 (Elite):** both sub-goals are **not met**: "≥ 60 % against the Soldier" (tournament: 0 of 20 wins) and
"Elite beats the Mirror". Round 9 only just passed the gate
(score 34.4 % vs 33.8 %), and in the independent tournament (below) Elite even ranks below the Mirror, so the acceptance was
noise from the 80 bench matches. Causes: the tuned Mirror is a much stronger starting point than before, and kill-weighted
self-play moves carry little signal (K/D below 0.25). Next steps: a stricter gate (more bench matches or a minimum margin),
more self-play per round, a longer reward horizon.

**Elo** (`models/elo.csv`): Bradley-Terry model over Rookie, Soldier, Adaptive, Mirror, Elite and all `elite_round_*`;
Soldier = 1000, one virtual draw against the Soldier stabilises the estimate, 95 % intervals by bootstrap.

Result (`python ml/scripts/evaluate.py --seeds 10 --seconds 60`, 20 duels of 60 s per pair):

| Level | Elo | 95 % interval |
|---|---|---|
| Adaptive | 1015 | 964–1068 |
| Soldier | 1000 | (anchor) |
| Rookie | 784 | 726–828 |
| Mirror | 753 | 711–788 |
| Elite (= round 9) | 711 | 670–748 |
| Rounds 0–8 (= Mirror) | 753 | ~710–790 |

The learned bots rank below the rule bots Soldier and Adaptive and level with Rookie; many of their duels end in a draw
(Mirror vs Elite: 16 of 20). Mirror and Elite do not differ significantly (the intervals overlap).

**Generalisation** (notebook 05, `models/generalization.csv`): play under unseen conditions – map styles `open` (no inner walls)
and `dense` (twice as many obstacles) against the Soldier, plus unknown opponents `camper` and `random`, seeds from 20 000.

Result (10 seeds per scenario, win rate / K/D):

| Scenario | Soldier | Mirror | Elite |
|---|---|---|---|
| standard vs Soldier | 30 % / 0.90 | 0 % / 0.25 | 0 % / 0.16 |
| `open` vs Soldier | 50 % / 1.00 | 0 % / 0.29 | 0 % / 0.11 |
| `dense` vs Soldier | 40 % / 0.88 | 30 % / 0.32 | 10 % / 0.16 |
| vs `camper` | 50 % / 0.80 | 10 % / 0.04 | 10 % / 0.04 |
| vs `random` | 70 % / 2.60 | 10 % / 0.04 | 10 % / 0.03 |

No breakdown on new maps (features stay valid, no fallbacks), but the learned bots stay clearly below the Soldier there too.
They are especially weak against the unfamiliar scripted opponents, having only seen human play.
With 10 seeds the rates are rough (± up to 30 percentage points).

**Humans vs. bots:** kill/death ratio (K/D) per level from the recordings.

**Inference time** (`npm run bench`, 3000 decisions, `models/inference.json`) – per decision incl. view and features:

| Bot | Mean | p99 |
|---|---|---|
| Rules | 18 µs | 77 µs |
| Mirror | 15 µs | 63 µs |
| Elite | 15 µs | 60 µs |
| Adaptive (at Soldier level) | 17 µs | 74 µs |
| features only | 10 µs | – |

Budget: one decision every 6 ticks = 100 ms (one tick 16.7 ms) – the bots use less than 0.1 % of it.

### 6. Deployment (`06_deployment.ipynb`, `tankml/export.py`)

The model is exported as JSON (`format: tank-mlp`): feature list, mean/standard deviation, weights and
biases per layer, feature version and metadata. The game validates the file on load (shape, version, features);
missing or broken models only lock that level, the server keeps running. Models are reloaded at every match start,
no restart is needed. `evaluate.py` writes `models/progress.json` for the
**progress page** (<http://localhost:3000/progress>, link in the lobby) with charts of all metrics.

### Training it yourself

Once (Python ≥ 3.10; tested locally with 3.11, CI with 3.12):

```bash
npm run ml:setup                 # creates ml/.venv and installs ml/requirements.txt (macOS, Linux, Windows)
source ml/.venv/bin/activate     # Windows: ml\.venv\Scripts\activate
```

`ml/requirements.txt` is pinned exactly; `ml/requirements-lock.txt` is the complete `pip freeze` (macOS, reference only).

Then, in the activated venv in the project folder (at least 3 recorded matches, preferably many more):

```bash
python ml/scripts/train_mirror.py --tune --cv   # Mirror    -> models/mirror.json, mirror_metrics.json, mirror_tuning.csv
python ml/scripts/ablation.py                   # ablation  -> models/ablation.csv
python ml/scripts/train_elite.py                # Elite     -> models/elite.json   (10 rounds, 2–3 min each)
python ml/scripts/evaluate.py                   # tournament + Elo -> models/progress.json, elo.csv
npm run bench                                   # inference time -> models/inference.json
```

The learning curve (`learning_curve.csv`) and generalisation (`generalization.csv`) are computed by notebooks 04 and 05; if the files already exist, they are only read (`RECOMPUTE` recomputes them).

Without `--tune`, `train_mirror.py` trains directly with the values from `config.MLP_PARAMS` (about 10 s).
Soldier practice data for the ablation: `python ml/scripts/generate_bot_data.py --matches 40 --out data/bot_recordings`.

| Option | Effect |
|---|---|
| `--owner "Name"` | only matches of this player (default: all humans; for `evaluate.py` the name used for K/D) |
| `--no-mirror` | without mirror augmentation |
| `--with-bots` | (Mirror) mix in Soldier rows with a small weight |
| `--tune`, `--grid-small`, `--cv`, `--k` | (Mirror) hyperparameter search (36 or 8 combinations), cross-validation by match, number of folds |
| `--variants`, `--bot-data` | (ablation) only selected variants, e.g. `none,mirror`; folder with Soldier data |
| `--rounds`, `--matches`, `--bench`, `--workers` | (Elite) rounds, matches per round, test matches, parallel processes; for a quick try `--rounds 2 --matches 20 --bench 10` |

An existing `elite.json` is first backed up as `elite_backup_<time>.json`; Ctrl+C saves the best model accepted so far.

**Notebooks:** `jupyter lab ml/notebooks`. They **read existing results** from `models/` (`mirror_tuning.csv`, `ablation.csv`,
`learning_curve.csv`, `elo.csv`, `generalization.csv`, `inference.json`) instead of recomputing everything. Parameters:

| Parameter | Effect |
|---|---|
| `RECOMPUTE` / `TANKML_RECOMPUTE=1` | recompute (a full run can take more than 30 min) |
| `QUICK` / `TANKML_QUICK=1` | tiny trial run |
| `ALL_HUMANS` (default `True`) | notebook 04 learns from all human matches like `train_mirror.py`; `False`: only `OWNER_NAME` |
| `OVERWRITE_MIRROR`, `OVERWRITE_ELITE` (default `False`) | do not overwrite existing models, write `*_notebook.json` instead |

`OWNER_NAME` is set in `ml/tankml/config.py` (or environment variable `TANKML_OWNER`). Without recordings the notebooks run
in **demo mode** with bot data and write nothing to `data/` or `models/`.
Regenerate: `python ml/notebooks/_build.py`. Practice data without humans: `python ml/scripts/generate_bot_data.py --matches 20 --out <folder>`.

---

## Project structure

```
server/        Node server: authoritative simulation (60 ticks/s), lobby, recording
  bots/        fair view, features, policies: rules, mlp, adaptive
  headless/    runner.js – simulation without networking for Python
  recording/   recorder – writes matches as JSONL
  bench/       inference.js – inference time measurement (npm run bench)
client/        browser: lobby, canvas rendering, bot brain, progress page, replay player
ml/
  tankml/      io, explore, prepare, augment, model, cv, metrics, selfplay, sim, evaluate, elo, export, config
  scripts/     train_mirror, train_elite, evaluate, ablation, record_showcase, generate_bot_data
  notebooks/   01–06 following CRISP-DM
  tests/       pytest
models/        mirror.json, elite.json, metrics (mirror_metrics, ablation, …), history, progress.json
data/          recordings/ (training data), replays/, bot_recordings/ – not in Git
scripts/       setup-ml.js (npm run ml:setup)
.github/       workflows/ci.yml – CI with Node and Python job
test/          integration and unit tests (node:test)
```

Technology: clients only send their keys as a bitmask; the server computes everything and sends 30 states/s,
the client interpolates about 70 ms in the past. All game values are in `server/constants.js`.

## Tests

```bash
npm test          # game: integration test with simulated players + unit tests
npm run ml:test   # Python part (needs ml/.venv; Windows: ml\.venv\Scripts\python -m pytest ml/tests)
npm run bench     # inference time of the bots
```

The CI (`.github/workflows/ci.yml`) runs `npm test` (Node job) and `pytest` (Python job) on every push and pull request.

## Troubleshooting

| Problem | Solution |
|---|---|
| Other players cannot reach the server | Use the address with `http://` and `:3000`; everyone on the same Wi-Fi (no guest network, no VPN); firewall: **System Settings → Network → Firewall → Options**, allow “node”. If necessary use a phone hotspot. The server logs every device that reaches it. |
| `.command`: “permission denied” | `chmod +x "Tank Arena starten.command"` |
| Port 3000 in use | `PORT=3001 npm start` |
| Mirror/Elite locked (“nicht trainiert” = not trained) | Model missing or has an old feature version: retrain, then “Zurück zur Lobby” (back to lobby). |
| “Keine Daten für Spieler …” (no data for player) | `--owner` or `OWNER_NAME` differs from the in-game name; the message lists the names found. |
| “mindestens 3 Partien benötigt” (at least 3 matches required) | Keep playing with recording on, then train again. |

## Contributors

| Person | Role |
|---|---|
| Nico Mirsberger | Development |
| Andre Richter ([github.com/Andreercz](https://github.com/Andreercz)) | Co-auditor and co-developer |
