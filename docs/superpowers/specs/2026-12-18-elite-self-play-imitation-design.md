# Elite: Learning From Its Own Good Moments — Design

Date: 2026-12-18 · Branch: `feature/mirror-regularisation` · Builds on
`2026-12-18-learning-bots-design.md` (replaces how Elite is trained, nothing else).

## 1. Intent

Elite must be a bot that is **stronger than Mirror** and got there **by learning**, so the owner
can show the improvement in the CRISP-DM write-up (school assignment, German notebooks).

Today Elite is trained by weight evolution (CEM: random noise on ~9 000 MLP weights, keep the best).
Measured on the owner's real Mirror (6 matches, features v2, temperature 1):

| Elite variant | vs Soldier wins (of 40) | K/D vs Soldier | shots / match |
|---|---|---|---|
| Mirror (start) | 1 | 0.15 | 13 |
| CEM, fitness kills − deaths | 0 | 0.01 | 0.9 (learned to hide) |
| CEM, fitness 3·kills − deaths | 3–5 | 0.23 | 120 (learned to spray) |

Random search on this many weights drifts into degenerate strategies instead of better play.

## 2. Goals, non-goals, anti-goals

**Goals**
1. Elite is trained by **reward-weighted imitation of its own self-play** (below), in Python.
2. Every round is **measured on fixed benchmark matches**; a round's model is only kept if it is
   not worse (no silent regression).
3. A **learning curve per round** (win rate vs Soldier and vs Mirror, K/D, shots per match) goes to
   the progress page and notebook 04, for the write-up.
4. Elite still **looks like the owner**: owner data stays in every round's training set.

**Non-goals**
- Deep RL frameworks (PyTorch, gym, PPO). Stays on scikit-learn + the existing headless runner.
- Changing the game, the features (v2) or Mirror.

**Anti-goals** (a failure even if the numbers rise)
- An Elite that wins by a degenerate trick (holding fire nonstop, hiding in a corner).
  Guard: shots per match and the action distribution are reported each round, and a round whose
  shots per match leave the band [0.5×, 3×] the owner's rate is rejected.
- Writing anything into `data/recordings` (self-play goes to a temp dir).

## 3. Approaches considered

| Approach | How | Trade-off |
|---|---|---|
| CEM on weights (current) | noise on all weights, keep the best | simple; measured above: does not improve, drifts to tricks |
| **Reward-weighted imitation of self-play** (chosen) | bot plays many matches, its moves are re-learned with weights from what followed (kill soon after → more, own death soon after → less) | reuses the existing training; signal comes from thousands of moves instead of one score per candidate; easy to explain |
| Policy-gradient RL (PPO etc.) | proper RL with value network | strongest in theory; new framework, much more code, hard to explain in a school write-up |

## 4. The method (what the builder implements)

One **round** `r` (start: model `M0` = `models/mirror.json`):

1. **Self-play.** Play `MATCHES` 1-vs-1 FFA matches of `SECONDS` s with the headless runner
   (`record`, temp dir, parallel `SimulatorPool`): learner `M_r` (sampled, temperature 1, as in the
   game) against a rotating pool — Rookie, Soldier, Mirror, and the last accepted Elite.
   Different seeds every round.
2. **Credit.** For each sample of the learner's tank at time `t` (after the existing `clean()`, which
   pairs each action with the state 0.1 s before it), compute
   `G = Σ_events  s · 0.5^((t_e − t) / HALF_LIFE)` over events with `t < t_e ≤ t + WINDOW`:
   `s = +1` for a kill by the learner, `s = −1` for the learner's death (any killer, incl. itself).
   Defaults: `HALF_LIFE = 1.0 s`, `WINDOW = 3.0 s`.
3. **Weights.** Advantage `A = G − mean(G)` over the round; weight `w = clip(exp(A / BETA), 0, W_MAX)`
   (`BETA = 0.5`, `W_MAX = 20`). Plain words: moves before a kill count up to 20× more, moves before
   an own death count less, ordinary moves ≈ 1×.
4. **Train** a fresh MLP (same `train_mlp`, same alpha, sample weights) on
   owner rows (weight 1, mirrored variants as in Mirror training) + this round's self-play rows
   (weights `w`, scaled so self-play is `SELF_SHARE = 0.5` of the total weight). Owner val/test
   matches are never trained on.
5. **Gate.** Benchmark candidate and current `M_r` on the same fixed seeds (`BENCH` games each vs
   Soldier and vs Mirror). Accept if `score(candidate) ≥ score(M_r)` and the shots-per-match guard
   holds; `score` = mean of win rate vs Soldier and vs Mirror (draw = ½). Otherwise keep `M_r`
   (and its data is still used next round, see 6).
6. **Replay.** Keep the self-play rows of the last `KEEP_ROUNDS = 3` rounds in the training set
   (re-weighted with their own round's credit), so one unlucky round does not wipe out progress.

Defaults: `ROUNDS = 10`, `MATCHES = 200`, `SECONDS = 60`, `BENCH = 40`. Rough cost per round on
the owner's machine: self-play ~0.5 min, loading + training ~1–2 min, benchmark ~0.2 min.

## 5. Where it lives

- `ml/tankml/selfplay.py` (new): `credit(samples, events, tank, half_life, window)`,
  `round_weights(G, beta, w_max)`, `play_round(...)`, `benchmark(...)`, `improve(...)` (the loop,
  with an `on_round` callback like `evolve`).
- `ml/scripts/train_elite.py`: uses `improve` (flags for the defaults above); keeps today's
  behaviour of backing up an existing `elite.json`, Ctrl+C saving the best accepted model, and
  `elite_round_N.json` per round (replaces `elite_gen_N.json`).
- History file `models/elite_history.json` rows become
  `{round, vsSoldier, vsMirror, kd, shotsPerMatch, accepted}`; `build_progress` and
  `client/progress.js` show "Elite: Siegquote je Runde" (two lines: vs Soldier, vs Mirror).
  Old `gen/best/mean` files are still read (shown as before) so nothing breaks.
- Notebook 04 (German): Elite section rewritten around the round loop (quick mode: 2 rounds,
  small numbers). A short markdown paragraph documents the CEM attempt and the table in §1 as
  "Versuch 1" — a CRISP-DM iteration worth showing. Notebook 01 text on Elite's method updated.
- `evolve.py` stays (with its tests) for that documented first attempt; `train_elite.py` and the
  notebooks no longer call it.

## 6. Success criteria

- Unit tests: `credit` (kill → positive before it, death → negative, nothing outside the window,
  only the learner's own events), weights (mean ≈ 1 for zero advantage, clipping), gate rejects a
  worse or spraying candidate, no files written outside the given temp/output dirs.
- End-to-end on the owner's data: after 10 rounds, Elite's benchmark score is **higher than
  Mirror's with non-overlapping Wilson intervals** vs Soldier. The business target from
  notebook 01 (≥ 60 % vs Soldier and vs Mirror) is reported honestly, met or not.

## 7. Left to the builder

File-internal structure, how rows are loaded from the temp recordings (existing `load_all` +
`clean`), exact progress-page styling, test fixtures. Defaults in §4 are starting values; the
builder may tune them once on the owner's data and must record the tuned values and why in the
notebook.
