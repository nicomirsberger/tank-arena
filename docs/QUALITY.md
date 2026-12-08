# Quality Criteria

> **Note:** The course asks for "DAS-Qualitätskriterien". In this document the criteria are mapped to the
> international quality model for AI systems **ISO/IEC 25059** (the AI extension of **ISO/IEC 25010**).
> The names can be renamed to the course's terms if needed.

ISO/IEC 25010 defines quality characteristics for software products (for example functional suitability,
performance efficiency, usability, reliability, security, maintainability). ISO/IEC 25059 keeps this model and
adds or changes sub-characteristics that are special for AI systems:

| ISO/IEC 25010 characteristic | AI-specific sub-characteristic in ISO/IEC 25059 |
|---|---|
| Functional suitability | **Functional correctness** (AI output can be wrong, must be measured), **functional adaptability** (the system can learn / be adapted with new data) |
| Usability | **User controllability** (users can control the AI), **transparency** (users can understand what the AI is and does) |
| Reliability | **Robustness** (works under unusual or unseen conditions) |
| Security | **Intervenability** (an operator can stop or override the AI) |

All numbers below are from `ml/results/*.json`.

## Overview table

| Quality characteristic | How the project addresses it | Evidence | Known gaps |
|---|---|---|---|
| **Functional correctness** | Two-level evaluation: offline (imitation quality) and online (does the bot win?). Baseline models give a reference. | Offline test set: MLP macro F1 0.810 vs baseline 0.163 (`metrics_expert.json`). Online: ML bot wins 98.5 % vs random, 100 % vs easy, 99.5 % vs medium, 73.0 % vs hard (`evaluation_expert.json`). Automated tests (`npm test`: unit tests in `test/bots.test.js`, integration tests in `test/test.js`). | "Fire" key F1 only 0.587 (rare class, 1.27 % of samples). Only duels were evaluated, not teams or free-for-all. |
| **Functional adaptability** | Complete, scripted retraining pipeline (`ml/run_pipeline.sh`). New data can be added (DAgger mode, more matches) and the model is retrained and re-evaluated with one command. | DAgger iteration was done: 600 matches, 663,796 rows; new model evaluated and compared (`metrics_dagger.json`, `evaluation_dagger.json`). | No learning during a running game (offline training only). No human gameplay data yet. |
| **Robustness** | Online evaluation on **seeds 900000+ never used for training** (new random maps, new situations). Opponents of different strength. Features are normalised and clipped (for example distances capped at 2). Invalid lobby input is handled (unknown difficulty → medium). A missing model does not break the game. A model with other features is rejected at load time. | 200 duels per pairing on unseen maps; tests for invalid bot requests and (when no model file exists) for the missing-model error (`test/test.js`); feature-name check in `server/bots/mlBot.js`, tested in `test/bots.test.js`. | 3 of 200 duels vs the random bot ended in a draw (time limit) – the bot sometimes does not find an erratic opponent. Self-kills from own bouncing bullets (59 in 200 duels vs random). No tests with noisy or manipulated input. |
| **User controllability** | Only the host can add and remove bots and choose the difficulty ("Leicht / Mittel / Schwer") of the rule bot. Bots can never become host. If the last human leaves, all bots are removed. | Lobby logic in `server/room.js`; tests "Bots: Host fügt hinzu/entfernt, Nicht-Host nicht, Bots nie Host …" in `test/test.js`. | The AI bot has no difficulty setting. Bots cannot be removed during a running match (only in the lobby). |
| **Transparency** | AI players are clearly marked in the lobby with a **KI** badge (rule bots: **BOT** + difficulty), so users always know they play against a machine. Full documentation of data, model and metrics. Feature importance chart. The model file is readable JSON (weights, scaler, thresholds, feature names). | `client/lobby.js` badges; `docs/CRISP-DM.md`; `ml/results/feature_importance_expert.png`; `ml/models/model.json`. | The MLP is a "black box" for single decisions; there is no per-decision explanation in the game. |
| **Intervenability** | The host can remove any bot in the lobby. The operator can replace or delete `ml/models/model.json` (the "KI-Bot" button is then disabled and the rule bot remains available). Bots only produce key bits, so they cannot do anything outside the game rules. | `removeBot` in `server/room.js`; `mlAvailable()` in `server/bots/index.js`; bit mask `& 31` in `server/game.js`. | No "stop" button for a bot during a match; the match must be finished or the lobby restarted. |
| **Performance efficiency** | Small network (31 → 64 → 64 → 5, 6,533 parameters), forward pass in plain JavaScript, no ML library at runtime. BFS path re-planned at most every 0.25 s. Headless simulation runs much faster than real time. | Model file about 134 KB. Evaluation: 1,200 duels (about 77,000 s of simulated game time) in 76.3 s (`evaluation_expert.json`, `runtimeSeconds` and `avgDurationS`). Load test with 8 players checks tick rate, update rate and packet size (`test/test.js`). | No separate benchmark of the time per decision. |
| **Maintainability / modularity** | Clear modules with one task each; one bot contract `decide(game, tank)` and one factory; pure perception functions; shared `observation.js` for training and inference (no training/serving skew). | `docs/ARCHITECTURE.md`; `server/bots/`; automated tests. | Original game code and comments are partly in German. Python and JavaScript must be kept in sync through `FEATURE_NAMES` (checked at load time). |
| **Reproducibility** (additional criterion, not an ISO characteristic) | Fixed seeds everywhere: match seeds for recording (expert 1–400, DAgger from 100000), split seed 42, `random_state=42` for tree and MLP, evaluation seeds 900000+. Seeded PRNG (mulberry32) for map, game and bots in `sim.js`. One script for the whole pipeline. | Re-running the training produced a byte-identical model file. Unit test "same seed gives the identical match" in `test/bots.test.js`. `ml/run_pipeline.sh`, `ml/requirements.txt`, `ml/data/sample_expert.csv` (first 2,000 rows of the expert CSV). | Package versions are given as minimum versions (`>=`), not pinned; other versions may give slightly different models. The full CSVs are not in Git (they are regenerated). |

## Data quality (supporting the characteristics above)

| Aspect | Finding | Handling |
|---|---|---|
| Completeness | 0 missing values in 444,655 expert rows | – |
| Duplicates | 113,837 duplicate rows | Removed before the split |
| Class balance | "fire" 1.27 %, "down" 3.71 % of samples | F1 instead of accuracy, per-key thresholds tuned on validation data |
| Leakage risk | Consecutive rows of one match are nearly identical | Split by whole matches (70 / 15 / 15) |
| Representativeness | Data covers duels, free-for-all and team matches against 4 opponent types on random maps | Still only bot data, no human behaviour |

## Ethical and societal aspects (short)

The system is a game; the risk is low. Relevant points: AI players are clearly labelled (KI badge), bots have no
unfair abilities beyond perfect perception, and no personal data is collected (training data comes only from bot-vs-bot simulations).
