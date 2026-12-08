# Architecture

This document explains the modules of Tank Arena, how they talk to each other, and why the system is built
in a modular way. Code comments in the original game files (`server/game.js`, `server/room.js`, `client/`)
are partly in German; the new bot and ML modules are commented in English.

## Overview

```mermaid
flowchart LR
    subgraph Browser["Browser (one per human player)"]
        UI["client/lobby.js<br/>lobby UI, results"]
        R["client/game.js<br/>canvas rendering, keyboard"]
    end

    subgraph Server["Node.js server"]
        IDX["server/index.js<br/>HTTP + WebSocket (ws)"]
        ROOM["server/room.js<br/>lobby, host, settings, bots"]
        GAME["server/game.js<br/>authoritative simulation, 60 ticks/s"]
        MAP["server/map.js<br/>random symmetric arena"]
        subgraph Bots["server/bots/"]
            F["index.js<br/>createBot() factory"]
            PER["perception.js"]
            OBS["observation.js<br/>31 features"]
            RB["ruleBot.js"]
            RND["randomBot.js"]
            ML["mlBot.js<br/>MLP forward pass"]
        end
    end

    subgraph Offline["Offline tools (no network)"]
        SIM["server/sim.js<br/>headless matches, seeded PRNG"]
        REC["ml/record.js"]
        TR["ml/train.py<br/>(Python, scikit-learn)"]
        EV["ml/evaluate.js"]
        MOD[("ml/models/model.json")]
    end

    UI <-- "WebSocket: lobby messages" --> IDX
    R <-- "WebSocket: key bits up,<br/>game state down (30/s)" --> IDX
    IDX --> ROOM
    ROOM -- "creates controllers" --> F
    ROOM --> GAME
    GAME --> MAP
    GAME -- "decide(game, tank)" --> RB & RND & ML
    F --> RB & RND & ML
    RB --> OBS
    ML --> OBS
    OBS --> PER
    ML -- "loads" --> MOD

    SIM --> GAME
    REC --> SIM
    EV --> SIM
    REC -- "CSV" --> TR
    TR -- "exports JSON" --> MOD
```

## Modules

| Module | Responsibility | Depends on |
|---|---|---|
| `server/index.js` | HTTP server for the static client files, WebSocket server, shows the LAN address | `room.js`, `ws` |
| `server/room.js` | Lobby: players, names, colors, host, settings, teams, adding/removing bots, start and end of a match | `game.js`, `bots/index.js` |
| `server/game.js` | Authoritative simulation: movement, bullets, bounces, hits, power-ups, respawn, scores. 60 ticks/s, sends state every 2nd tick (30 updates/s). Accepts a `controllers` map (bots) and an optional `onTick` hook (data recording) | `map.js`, `constants.js` |
| `server/map.js` | Random mirror-symmetric arena, flood-fill check that all areas are reachable | `constants.js` |
| `server/constants.js` | All game values and the key bits (`KEY_LEFT`, `KEY_RIGHT`, `KEY_UP`, `KEY_DOWN`, `KEY_FIRE`) | – |
| `server/sim.js` | Runs complete matches without network/browser, as fast as the CPU allows, with a seeded PRNG (mulberry32) | `game.js`, `bots/index.js` |
| `server/bots/perception.js` | Pure helper functions: DDA ray casting, line of sight, BFS path finding on the grid, nearest enemy, most dangerous bullet, nearest power-up | `constants.js` |
| `server/bots/observation.js` | Turns the game state into the 31-feature ego-centric vector (`FEATURE_NAMES`) | `perception.js` |
| `server/bots/ruleBot.js` | Rule-based expert (state machine EVADE / ATTACK / COLLECT / HUNT + UNSTUCK), difficulties easy/medium/hard | `observation.js`, `perception.js` |
| `server/bots/randomBot.js` | Random baseline (random keys, held for 0.2–0.8 s) | – |
| `server/bots/mlBot.js` | Loads `ml/models/model.json`, forward pass of the MLP in plain JavaScript, probabilities → key bits | `observation.js` |
| `server/bots/index.js` | `createBot(kind, opts)` factory, `mlAvailable()` | all bots |
| `client/*` | Browser client: name screen, lobby (incl. bot panel), canvas rendering with interpolation, HUD, keyboard | WebSocket only |
| `ml/record.js` | Data collection (expert or DAgger mode) → CSV | `sim.js`, `observation.js`, `ruleBot.js` |
| `ml/train.py` | Data understanding, preparation, modeling, offline evaluation, export of the MLP as JSON | CSV files only |
| `ml/evaluate.js` | Online evaluation: tournament between bots | `sim.js`, `mlBot.js` |

## The bot interface (contract)

Every bot is a "controller" object with one method:

```js
decide(game, tank) -> inputBits   // integer 0..31, same bit mask as a human keyboard
```

- `game.step()` calls `decide()` **once per tick** for every living bot tank and stores the result as `tank.input`
  (masked with `& 31`). From then on the game treats it exactly like the input of a human player.
- A bot can only press keys. It cannot move faster, shoot more often or see through walls in a way the game rules
  would not allow. The only "advantage" is perfect perception of the visible game state.
- `createBot(kind, opts)` in `server/bots/index.js` creates a bot of kind `'rule'`, `'ml'` or `'random'`.
  `room.js` (live game) and `sim.js` (headless) both use this factory.

Difficulties of the rule bot (`ruleBot.js`):

| Difficulty | Decides every … ticks | Aim tolerance (rad) | Aim noise (rad) | Evade probability |
|---|---|---|---|---|
| easy ("Leicht") | 14 | 0.16 | 0.18 | 0.4 |
| medium ("Mittel") | 6 | 0.09 | 0.07 | 0.8 |
| hard ("Schwer") | 2 | 0.05 | 0.00 | 1.0 |

The ML bot has no difficulty setting; it decides every tick.

## Data flow of the ML bot in one tick

1. `game.step()` calls `MLBot.decide(game, tank)`.
2. `observe()` (observation.js) computes the 31 features using `perception.js`
   (the BFS path is cached and re-planned at most every 0.25 s).
3. `predict()` standardises the features with the exported scaler values and runs the network
   31 → 64 (ReLU) → 64 (ReLU) → 5 (sigmoid).
4. `toBits()` compares every probability with its tuned threshold. If left and right (or up and down) are both
   active, only the one with the higher probability is kept.
5. The game applies the key bits like a keyboard input.

## Why modular?

- **Swap bots easily.** All bots share one contract (`decide`) and one factory. Adding a new bot type means one new file
  and one line in `createBot()`. The game and the lobby do not change.
- **Test and evaluate in isolation.** `perception.js` contains pure functions without side effects. `sim.js` runs a match
  without network or browser, so bots can be tested and compared automatically (`test/bots.test.js`, `test/test.js`, `ml/evaluate.js`).
- **Same observation code for training and inference.** `observation.js` is used by `record.js` (training data) and by
  `mlBot.js` (playing). This avoids **training/serving skew**, a common error where features are computed slightly
  differently in production than during training. In addition, `mlBot.js` checks that the feature names stored in the
  model are exactly the current `FEATURE_NAMES`.
- **Clear border between Python and JavaScript.** Training uses Python (scikit-learn); the result is a plain JSON file.
  The game server does not need Python or any ML library, it only reads JSON.
- **The game stays independent of the AI.** If `ml/models/model.json` is missing, the game still works;
  only the "KI-Bot" button is disabled. A missing model is not cached, so a model trained while the server runs
  is picked up for new bots without a restart.
- **Reproducible experiments.** `sim.js` uses a seeded PRNG for the map, the game and the rule bots, so a match with the
  same seed and the same bots is repeatable.

## Network protocol (short)

- Client → server: JSON messages, for example `join`, `input` (key bits), `settings`, `addBot`, `removeBot`, `start`.
- Server → client: lobby state, `start` (map), state updates `s` (30 per second, with events like shots and kills), `end` (ranking).
- The client draws about 70 ms "in the past" and interpolates between two server states for smooth movement.
- The arena has a fixed logical size of 1600 × 900 and is scaled to the browser window.
