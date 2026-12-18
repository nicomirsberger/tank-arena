# Learning Bots, Difficulty Levels & Game Expansion — Design

Date: 2026-12-18 · Branch: `feature/learning-bots`

## 1. Intent

Tank Arena is a LAN multiplayer tank game (Node server, browser canvas client, German UI).
It has **no computer opponents** today; the only "bots" are scripted test clients.

The owner must, for a school assignment:

- add computer tanks that **learn from data and get better**,
- run that work through the **CRISP-DM** phases (Business Understanding, Data Understanding,
  Data Preparation, Modeling, Evaluation, Deployment),
- do **all data and machine-learning work in Python** (teacher requirement); the game,
  website and everything else may stay JavaScript,
- keep the **code base modular**.

The owner will play matches **solo** and wants that play recorded as training data.
They also want the game expanded creatively and **difficulty levels** to play against.

Success: the owner can play solo against bots at five levels, record their play, run the
Python notebooks phase by phase, produce a "Mirror" bot that plays like them and an "Elite"
bot that beats it, and show the improvement to their teacher on a progress page.

## 2. Goals, non-goals, anti-goals

**Goals**
1. Bots that play through the same 5-key input as humans, filling lobby slots.
2. Match recording to disk (all tanks, human and bot), on by default.
3. Python package + six CRISP-DM notebooks: explore → clean → train (imitation) →
   self-play improvement (Elite) → evaluate → export model to the game.
4. Difficulty levels: Rookie, Soldier, Mirror, Elite, Adaptive.
5. Game expansion: Survival mode, three new power-ups, "bot brain" overlay, progress page.
6. Modular code: game logic split into focused modules; bots, recorder, headless runner,
   ML each separate.

**Non-goals**
- King of the Hill, destructible walls (explicitly deferred).
- Online / internet play, accounts, persistence beyond files.
- GPU training, deep RL frameworks.

**Anti-goals (failure even if it "works")**
- ML done in JavaScript. Evolution/training loops must live in Python; Node only *simulates*
  and *runs inference* with exported weights.
- Bots cheating: bots get no information a human couldn't see on screen and act only via
  the 5 key bits.
- Breaking existing multiplayer: all current tests keep passing; LAN play without bots
  behaves as before.
- Feature math duplicated in two languages and drifting apart (see §4.3).

## 3. Constraints

- Node ≥ 18, sole runtime dependency `ws`. No bundler; client is plain scripts.
- Python 3.10+, dependencies: `numpy`, `pandas`, `matplotlib`, `scikit-learn`, `jupyter`,
  `pytest`. No PyTorch (keeps install simple; model is small).
- Server is authoritative, 60 ticks/s, 30 state msgs/s. Arena 1600×900, grid 32×18 cells.
- Every match uses a new random symmetric map → bots must generalise, not memorise.
- UI text is German, matching the existing game.

## 4. Approaches

### 4.1 Data source (chosen by owner: **C**)
- A — imitate recorded human play. Best CRISP-DM fit, capped at human skill.
- B — self-play only. Can exceed humans, but generated data makes the data phases thin.
- **C — both**: imitate the owner first (Mirror), then improve by self-play (Elite). Chosen.

### 4.2 Tech split (chosen by owner: **Python for data/ML, JS for game**)
- **1. Python notebooks + package for data/ML; exported JSON weights run in Node.** Chosen
  (teacher requires Python for data and ML).
- 2. All JavaScript (TensorFlow.js). Rejected: violates the teacher requirement.
- 3. Python with decision trees. Rejected: can't be refined by self-play, breaks the A→B story.

### 4.3 Where features are computed (builder decision, my call)
- a. Log raw state only; compute features in Python **and** re-implement in JS for live bots.
  Rejected: two implementations drift.
- **b. One JS feature extractor (`server/bots/features.js`) computes a rich candidate set
  (~40 values) at record time and at play time; recordings store raw state *and* candidate
  features. Python does selection, cleaning, scaling, labelling.** Chosen: one source of truth
  for feature math, Data Preparation in Python still has real work.

### 4.4 How self-play reaches Python (my call)
- **Headless Node simulator driven by Python over stdin/stdout (JSON lines).** Python owns the
  evolution loop and sends candidate weights; Node runs matches faster than real time and
  returns results. Game rules stay single-source.
- Rejected: porting the simulation to Python (duplicate rules), or running evolution in Node
  (ML in JS).

## 5. Design

### 5.1 Module layout

```
server/
  index.js            (unchanged role) + serves /progress and /data/progress.json
  room.js             lobby; + bot slots, levels, recording toggle
  constants.js        + new power-up, survival, bot constants
  map.js              unchanged
  game/
    Game.js           orchestrator: tick loop, step(), wiring of systems below
    tanks.js          movement, wall collision, separation, spawn/respawn
    bullets.js        firing, bullet physics, bounces, hits (ricochet aware)
    powerups.js       spawn/pickup/expiry for shield, rapid, speed, ricochet, mine, cloak
    mines.js          mine placement, arming, triggering
    scoring.js        kills, team scores, ranking, win checks
    modes/
      ffa.js  teams.js  survival.js   mode objects: spawn rules, win rules, team logic
    net.js            startMessage / state / scores serialisation
  bots/
    BotController.js  one per bot tank; every 100 ms reads a view, chooses keys, setInput()
    view.js           builds the bot's fair view of the game (what a human could see)
    features.js       candidate feature vector from a view (single source of truth)
    policies/
      rules.js        rule-based policy (Rookie / Soldier parameters)
      mlp.js          loads exported model JSON, forward pass, returns action probs
      adaptive.js     wraps the others, switches level during the match
    levels.js         level registry: name, policy factory, availability check
    pathfinding.js    A* on the 32×18 grid (used by rules policy)
  recording/
    Recorder.js       samples at 10 Hz, writes JSONL to data/recordings/
  headless/
    runner.js         CLI: JSON-lines protocol on stdin/stdout for Python
client/
  index.html, style.css, lobby.js (+ bot slot UI, recording toggle)
  game.js             split into: input.js, net.js (interp), render.js, effects.js, hud.js
  brain.js            bot brain overlay
  progress.html, progress.js   progress page (no chart library; SVG drawn by hand)
ml/
  requirements.txt
  tankml/             importable package used by notebooks and scripts
    io.py  explore.py  prepare.py  model.py  export.py  sim.py  evolve.py  evaluate.py
  notebooks/
    01_business_understanding.ipynb … 06_deployment.ipynb
  scripts/            train_mirror.py, train_elite.py, evaluate.py, export.py (CLI wrappers)
  tests/              pytest
data/
  recordings/         *.jsonl (git-ignored)
models/
  mirror.json, elite.json, elite_gen_*.json   (exported, loaded by Node)
  progress.json       evaluation results; served by the server at /data/progress.json (my call)
```

The `server/game.js` split is a **behaviour-preserving refactor done first**, guarded by
the existing `npm test`. `client/game.js` split likewise; files loaded as ordered
`<script>` tags sharing the `window.TankGame` namespace (no bundler, no ES-module change).

### 5.2 Bots

- **Lobby:** the host can add bot slots ("+ Bot") and pick each bot's level. Bots take
  colours and count toward the 8-player cap and minimum player counts, so one human + one
  bot can start a match. Bot names: "Bot Rookie 1", etc. Bot tanks show a small "BOT" tag.
- **Control:** `BotController` runs inside the server tick, decides every 100 ms (6 ticks),
  holds keys between decisions, calls `game.setInput(id, bits)` exactly like a client.
- **Fair view (`view.js`):** own tank state; other tanks only if alive and **not cloaked**;
  bullets and power-ups visible on screen; mines only own/visible (see §5.4); the static map.
  No access to other tanks' inputs or internal timers beyond what the HUD shows.
- **Actions:** 18 discrete actions = turn {L,none,R} × move {fwd,none,back} × fire {0,1}.

### 5.3 Difficulty levels

| Level | Policy | Notes |
|---|---|---|
| Rookie | rules.js | reaction delay ~400 ms, aim noise ±0.25 rad, fires only when aim error < 0.3, no bounce shots, ignores power-ups 50 % |
| Soldier | rules.js | delay ~120 ms, aim noise ±0.05, dodges bullets on collision course, A* to power-ups and enemies, uses one-bounce shots |
| Mirror | mlp.js + `models/mirror.json` | imitation of the owner's recordings |
| Elite | mlp.js + `models/elite.json` | Mirror improved by self-play |
| Adaptive | adaptive.js | starts at Soldier; every 30 s compares the bot's kills vs. its deaths against human players over the last 60 s; if humans lead by ≥ 2 net kills → step up, if bot leads by ≥ 2 → step down; ladder Rookie↔Soldier↔Mirror↔Elite, skipping unavailable levels |

If a model file is missing, that level is greyed out in the lobby with the hint
"Noch nicht trainiert". Adaptive skips missing levels.

MLP inference: sample from action probabilities with temperature 0.5 for Mirror (keeps
human-like variety), argmax for Elite. (Builder may tune.)

### 5.4 Game expansion

**Survival mode** (third mode next to "Alle gegen alle" / "2 Teams"):
- Humans form team 0, bots team 1 (reuses team logic, no friendly fire).
- Each human has 3 lives; no respawn after the last life (spectates).
- Waves: wave *n* spawns `min(1 + n, 7 - humans)` bots. Level mix rises: waves 1–2 Rookie,
  3–4 Soldier, 5+ mixes in Mirror/Elite if available (else Soldier). Bots do not respawn;
  wave cleared → 5 s break → next wave; one random power-up drops at each break.
- Ends when all humans are out. Result screen shows waves survived and kills.
- Win settings (kills/time) hidden in this mode. Min 1 human, no extra bots needed.

**New power-ups** (all 8 s, existing spawn rules, added to the random pool):
- **Ricochet:** bullets bounce up to 3 times instead of 1.
- **Mine:** on pickup you carry **3 mines** (no time limit until used or you die).
  Holding **reverse (↓) + fire** drops a mine behind you instead of shooting (respects fire
  cooldown); normal fire still shoots. No new key needed, so bots keep the same 18 actions.
  Mines arm after 1 s, are visible only to
  the owner (and teammates), others see a faint shimmer within 80 px; trigger on enemy
  contact, kill like a bullet (shield/protection apply), vanish after 20 s.
- **Cloak:** for 5 s your tank is invisible to opponents (owner sees it at 40 % opacity);
  firing reveals you for 0.5 s. Bots respect cloak through `view.js`.

Power-up HUD and icons extended; network state carries the new timers/flags; clients only
receive mines/cloaked tanks they are allowed to see (server filters per player).

**Bot brain overlay:** key **B** toggles. Above each bot: five small key indicators
(←, →, ↑, ↓, fire) lit by the chosen action, plus a confidence bar (probability of the chosen
action; rules bots show "Regeln" instead). Server adds a compact `br` field to state messages
only while at least one client has the overlay on.

**Progress page** (`/progress`, linked from lobby): reads `/data/progress.json` written by
the Python evaluation. Shows: win-rate of each model generation vs. Soldier and vs. Mirror,
Elite fitness per generation, Mirror's action-prediction accuracy, matches recorded and
hours of play, and the owner's K/D against each level over time (from recordings).

### 5.5 Recording

- `Recorder` attaches to a running `Game`; samples every 6 ticks (10 Hz).
- One file per match: `data/recordings/YYYY-MM-DD_HH-MM-SS_<mode>.jsonl`.
  Line 1: header (map grid, spawns, settings, players with `kind: human|bot`, bot level,
  constants version). Then one line per sample per alive tank:
  `{t, tank, kind, level, feat:[…], action:0..17, keys:bits}`, plus one **world snapshot**
  line per sample tick (all tanks incl. timers/flags/mines carried, all bullets, power-ups,
  mines). Event lines (`kill`, `pick`, `shot`, `spawn`). Last line: result.
  (~1.5 MB per 5-minute match; acceptable.)
- **Re-featurize (my call):** because snapshots hold the full scene, the headless runner has a
  `refeaturize` command that rebuilds `feat` for an old recording with the current
  `features.js`. Changing the feature list later never makes the owner's recordings useless.
- **Owner identification (my call):** the header stores each player's name. `ml/config.py`
  has `OWNER_NAME`; `prepare.py` keeps only samples from human tanks with that name. Matches
  with friends are still recorded and usable for exploration, but don't enter Mirror's
  training data unless chosen.
- Host toggle in lobby "Spiel aufzeichnen" (default on). Survival matches are recorded too.
- `data/` is git-ignored.

### 5.6 Headless runner (`server/headless/runner.js`)

JSON-lines over stdin/stdout. Commands:
- `{"cmd":"match","seed":…, "mode":"ffa", "seconds":120,
   "bots":[{"policy":"mlp","weights":{…}}, {"policy":"rules","level":"soldier"}]}`
  → `{"ok":true,"result":{per-bot kills, deaths, shots, hits, damage dealt…}}`
- `{"cmd":"record", …}` same but also writes a recording (used to generate bot data).
- `{"cmd":"refeaturize","in":path,"out":path}` rebuilds feature vectors from world snapshots.
- `{"cmd":"quit"}`.
Runs `Game.step()` in a tight loop with no timer and a no-op broadcast; seeded RNG for
reproducibility. Target: ≥ 50× real time for 4 bots.

### 5.7 Python / CRISP-DM

Package `ml/tankml` does the work; notebooks narrate each phase, call the package, and show
charts. **All notebook text, chart titles and axis labels in German** (owner's decision).
Code identifiers stay English.

1. **Business Understanding** — goal (bots that improve), success criteria
   (Mirror ≥ 60 % action agreement with owner on held-out matches; Elite beats Mirror and
   Soldier ≥ 60 % of 2-minute duels), constraints, plan. Thresholds are targets, not gates:
   a missed target is reported and discussed in Evaluation (my call). Planning assumption
   (my call): ~10 recorded solo matches of ~5 min (~30k samples); MLP sized accordingly
   (default 2×64), Soldier recordings added with lower weight if owner data is scarce.
2. **Data Understanding** — load recordings (`io.py`), describe: matches, samples per
   source, action distribution, heatmaps of position, distance-to-enemy histograms,
   owner vs. bot behaviour comparison, data quality checks.
3. **Data Preparation** (`prepare.py`) — keep owner's samples (+ optional Soldier samples,
   weighted lower), drop dead/respawn/spawn-protected frames, drop idle streaks, feature
   selection from the candidate set, scaling (mean/std saved into model), action label
   balancing (class weights), split **by match** into train/val/test.
4. **Modeling** (`model.py`) — baseline (majority class, rules-bot agreement), then
   `sklearn.neural_network.MLPClassifier` (e.g. 2 hidden layers of 64), 18-class softmax.
   Then **Elite** (`evolve.py`): evolution strategy over the MLP weights initialised from
   Mirror; fitness = kills − deaths (+ small hit-accuracy term) over N headless matches
   against Soldier, Mirror and the current best Elite (`sim.py` talks to the runner).
   Each generation's best exported as `elite_gen_<n>.json`.
5. **Evaluation** (`evaluate.py`) — accuracy/confusion matrix on test matches; tournament
   between Rookie, Soldier, Mirror, Elite generations (win rates with confidence intervals);
   writes `models/progress.json`; compare against success criteria.
6. **Deployment** (`export.py`) — write `models/mirror.json` / `elite.json`:
   `{version, features:[names], mean, std, layers:[{W,b,activation}], actions}`;
   Node `mlp.js` validates `features` against `features.js` and refuses mismatches.

Scripts in `ml/scripts` let the same steps run without Jupyter.

### 5.8 Testing

- Existing `npm test` passes after each refactor step.
- New Node tests: bot fills slot & solo start, bots only use 5 bits, view hides cloaked
  tanks, rules bot hits a stationary target, recorder file format, headless runner
  determinism with seed, survival wave flow, each new power-up, MLP forward pass matches a
  fixture computed in Python.
- Python `pytest`: loading, preparation (no leakage across split), export round-trip,
  sim protocol (spawns runner).

## 6. Order of work

1. Refactor `server/game.js` into modules; split `client/game.js`. Tests green.
2. Bots: view, features, rules policy, levels Rookie/Soldier, lobby bot slots.
3. Expansion: power-ups, survival mode.
4. Recorder + headless runner.
5. Python package + notebooks (with recordings from Soldier bots so it runs before the
   owner has played).
6. MLP policy, Mirror/Elite/Adaptive levels, brain overlay, progress page.
7. README (German) updated: bots, levels, survival, recording, Python setup & notebooks.

The owner records their matches after step 4; steps 5–6 can use bot data until then.

## 7. Left to the builder

Exact feature list (within the candidate idea: own state, nearest 2 enemies relative
angle/distance/visibility, 8 wall ray distances, nearest 3 bullets relative position and
velocity + "on collision course", nearest power-up, power-up timers, ammo/cooldown);
MLP size; ES hyper-parameters; visual styling of new UI (match existing dark glass style);
exact rules-bot behaviours within the level table.
