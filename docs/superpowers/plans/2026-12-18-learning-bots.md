# Learning Bots, Difficulty Levels & Game Expansion — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add computer tanks at five difficulty levels that learn from recorded play (imitation in Python, then self-play evolution in Python), plus Survival mode, three power-ups, a bot-brain overlay and a progress page — in a modular code base.

**Architecture:** The authoritative Node simulation is split into focused systems and gains a per-tick controller hook. Bots are server-side controllers that see a fair view and emit the same 5 key bits as humans. A recorder writes JSONL; a headless runner exposes the simulation to Python over stdin/stdout so all training stays in Python; exported JSON weights run in a tiny JS forward pass.

**Tech Stack:** Node ≥ 18 (`ws` only, `node:test` for new unit tests), plain browser scripts, Python 3.10+ (`numpy`, `pandas`, `matplotlib`, `scikit-learn`, `jupyter`, `nbformat`, `pytest`).

**Spec:** `docs/superpowers/specs/2026-12-18-learning-bots-design.md` — read it before any task.

## Global Constraints

- Node ≥ 18; sole runtime npm dependency stays `ws`. No bundler; client files are classic `<script>` tags sharing `window.TankGame`.
- Python deps exactly: `numpy`, `pandas`, `matplotlib`, `scikit-learn`, `jupyter`, `nbformat`, `pytest`. No PyTorch.
- All ML (training, evolution loop, evaluation) in Python. Node only simulates and runs inference.
- Bots act only through `game.setInput(id, bits)` with bits `& 31`, decide every 6 ticks (100 ms), and read only `server/bots/view.js` output.
- 60 ticks/s simulation, 30 state messages/s. Arena 1600×900, grid 32×18, `CELL` 50.
- All user-facing UI text and README in German. Notebook prose, chart titles and axis labels in German. Code identifiers in English.
- `npm test` must stay green after every task. It becomes: `node test/test.js && node --test test/unit/`.
- `data/` is git-ignored. `models/*.json` are committed only when the owner trains them (not by tasks), except test fixtures under `test/fixtures/`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Missing or corrupt model file** (`models/mirror.json` absent, truncated, or built for a different feature list): server must start, level shows "Noch nicht trainiert", never crash mid-match. → test in Task 10.
2. **Human leaves a match with only bots left** (FFA/teams): match must end as today (`finish('players')`) — bots don't keep an empty server busy. → test in Task 5.
3. **Bots in a full lobby / 8-player cap**: adding a bot when 8 slots are used is refused; a human joining when bots fill the lobby still gets in by replacing the newest bot. → test in Task 5.
4. **Recording disk errors / interrupted match** (server killed, disconnect ends match): file is valid JSONL up to the last line; Python loader tolerates a missing result line. → tests in Tasks 8 and 12.
5. **Recordings with zero owner samples** (wrong `OWNER_NAME`, friends-only matches): `prepare.py` raises a clear German error naming the names it found, rather than training on nothing. → test in Task 13.

---

## File Structure

```
server/
  game.js                 shim: module.exports = require('./game/Game')
  game/Game.js            class Game: state, step(), controllers, wiring
  game/tanks.js           updateTank, collideWalls, separateTanks, initialSpawn, respawn
  game/bullets.js         tryFire, bulletBlocked, updateBullets, hitTank, kill
  game/powerups.js        updatePowerups, spawnPowerup, applyPowerup
  game/mines.js           dropMine, updateMines
  game/scoring.js         teamScores, ranking, checkKillWin, buildResult
  game/net.js             startMessage, scoresMessage, stateFor(viewerId)
  game/modes/index.js     getMode(name)
  game/modes/ffa.js  teams.js  survival.js
  util/rng.js             mulberry32(seed) -> () => number
  bots/actions.js         18-action encoding
  bots/view.js            buildView(game, tankId)
  bots/features.js        FEATURE_NAMES, FEATURES_VERSION, extractFeatures(view)
  bots/pathfinding.js     findPath(grid, from, to)
  bots/BotController.js
  bots/levels.js          LEVELS, createPolicy(level, opts), availableLevels()
  bots/policies/rules.js  createRulesPolicy(params)
  bots/policies/mlp.js    loadModel(path|object), createMlpPolicy(model, opts)
  bots/policies/adaptive.js
  recording/Recorder.js
  headless/runner.js
client/
  input.js net.js effects.js render.js hud.js   (split of game.js; game.js keeps start/stop/frame glue)
  brain.js  progress.html  progress.js
ml/
  requirements.txt  pytest.ini
  tankml/__init__.py config.py io.py explore.py prepare.py model.py export.py sim.py evolve.py evaluate.py
  scripts/generate_bot_data.py train_mirror.py train_elite.py evaluate.py
  notebooks/01_business_understanding.ipynb … 06_deployment.ipynb
  notebooks/_build.py      builds the six notebooks from Python source (nbformat)
  tests/
test/
  test.js                 existing integration tests (unchanged except helpers)
  unit/*.test.js          new node:test files
  fixtures/mlp_tiny.json  fixture_recording.jsonl
```

---

### Task 1: Split server game into modules + controller hook + seeded RNG

Behaviour-preserving refactor of `server/game.js` (607 lines) into the files above. No rule changes.

**Files:**
- Create: `server/game/Game.js`, `server/game/tanks.js`, `server/game/bullets.js`, `server/game/powerups.js`, `server/game/scoring.js`, `server/game/net.js`, `server/game/modes/index.js`, `server/game/modes/ffa.js`, `server/game/modes/teams.js`, `server/util/rng.js`
- Modify: `server/game.js` (becomes shim), `package.json` (test script)
- Test: `test/unit/game-core.test.js`

**Interfaces:**
- Produces:
  - `new Game({ players, settings, broadcast, onEnd, rng, sendState })` — `sendState(buildFor: (viewerId:number)=>object)` is optional; default calls `broadcast(buildFor(null), true)`. Players may carry `kind: 'human'|'bot'` and `level` (passed through to tanks).
  - `game.step(dt)` public; `game.start()` still owns the timer; headless code calls `step` directly.
  - `game.addController(c)` where `c.tick(game)` is called at the **start** of every `step`, before tanks update. `game.controllers` array.
  - `game.on(eventName, fn)` / internal `game.emit(name, ...args)` — events: `'tick'` (after step), `'kill'(victim, killer)`, `'pick'(tank, type)`, `'shot'(tank, bullet)`, `'spawn'(tank)`, `'end'(result)`. Used by Recorder, survival mode, adaptive.
  - `game.mode` = mode object from `getMode(settings.mode)` with shape
    `{ name, minHumans, minPlayers, setup(game), initialSpawn(game), canDamage(game, shooter, victim) -> bool, onKill(game, victim, killer), shouldRespawn(game, tank) -> bool, checkEnd(game) -> reason|null, onPlayerLeft(game) -> reason|null, decorateResult(game, result) }`
  - `mulberry32(seed:number) -> () => number` in `server/util/rng.js`.
- `require('./server/game').Game` keeps working (room.js and test.js untouched in behaviour).

- [ ] **Step 1: Write failing unit tests** in `test/unit/game-core.test.js` (node:test + assert):
  - `mulberry32(42)` called twice with fresh instances yields identical first 5 numbers; values in [0,1).
  - `new Game({players:[{id:1,name:'A',colorIndex:0,team:null},{id:2,name:'B',colorIndex:1,team:null}], settings:{mode:'ffa',winType:'kills',kills:5,minutes:5}, broadcast(){}, onEnd(){}, rng: mulberry32(1)})` then `for 600 steps game.step(1/60)` → `game.time ≈ 10` (±1e-6), no timer created.
  - Two games built with `mulberry32(7)` and identical inputs produce identical tank positions after 300 steps (determinism).
  - A controller `{tick(g){ calls.push(g.tickCount) }}` added via `addController` is called once per step, before tank update (assert it sees `tickCount` values 0,1,2…).
  - `game.on('kill', fn)` fires when one tank shoots another set up like `lineUp` in test.js.
  - `getMode('ffa').minPlayers === 2`, `getMode('teams').minPlayers === 4`.
- [ ] **Step 2: Run** `node --test test/unit/` → FAIL (modules missing).
- [ ] **Step 3: Move code.** Each system file exports plain functions taking `game` first (e.g. `updateTank(game, tank, dt)`). `Game.js` keeps state and calls them. Team-specific branches (`settings.mode === 'teams'`) move into `modes/teams.js` (`canDamage`, `initialSpawn`, `onPlayerLeft`, winner in `decorateResult`). `server/game.js` = `module.exports = require('./game/Game');`.
- [ ] **Step 4: Update** `package.json` `"test": "node test/test.js && node --test test/unit/"`.
- [ ] **Step 5: Run** `npm test` → all old integration tests and new unit tests PASS.
- [ ] **Step 6: Commit** `refactor(server): split game into modules, add controller hook and seeded rng`.

---

### Task 2: Split client game.js into modules

**Files:**
- Create: `client/input.js`, `client/net.js`, `client/effects.js`, `client/render.js`, `client/hud.js`
- Modify: `client/game.js` (glue only: `start`, `stop`, `onEnd`, `frame`, public API), `client/index.html` (script order)

**Interfaces:**
- Each file attaches to `window.TankGame = window.TankGame || {}` sub-namespaces: `TankGame.input` (`currentMask`, `syncInput`, `clearKeys`, `KEYMAP`), `TankGame.net` (`onState`, `onScores`, `renderState(now)`, `INTERP_DELAY`), `TankGame.fx` (particles, `explosion`, …), `TankGame.render` (`resize`, `buildBackground`, `draw`, `drawTank`, `drawPowerup`), `TankGame.hud` (`updateHud`, `renderScores`, `addKillfeed`). Shared state object `TankGame.state` (tanks, map, myId, settings).
- `lobby.js` calls the same public functions as before (`TankGame.start(msg,id)`, etc.) — unchanged contract.
- Script order in `index.html`: `effects.js, render.js, hud.js, net.js, input.js, game.js, lobby.js`.

- [ ] **Step 1: Move functions** into the files by the grouping above; no behaviour change.
- [ ] **Step 2: Verify** `npm test` PASS.
- [ ] **Step 3: Verify in browser:** `npm start`, open `http://localhost:3000` in two tabs, join both, start FFA, drive, shoot, pick a power-up, finish by kills. Expected: no console errors, visuals identical to before (compare with `git stash` build if unsure).
- [ ] **Step 4: Commit** `refactor(client): split game.js into input/net/effects/render/hud`.

---

### Task 3: Bot core — actions, view, features, pathfinding, controller

**Files:**
- Create: `server/bots/actions.js`, `server/bots/view.js`, `server/bots/features.js`, `server/bots/pathfinding.js`, `server/bots/BotController.js`
- Test: `test/unit/bots-core.test.js`

**Interfaces:**
- `actions.js`: `ACTION_COUNT = 18`; `actionToBits(i)`; `bitsToAction(bits)`; index = `turn*6 + move*2 + fire` with turn 0=none,1=left,2=right; move 0=none,1=fwd(UP),2=back(DOWN); fire 0/1. Bits use `C.KEY_*`. `bitsToAction` treats L+R as none, U+D as none.
- `buildView(game, tankId) -> View`:
  `{ t, self:{id,x,y,angle,alive,team,protected,shield,rapid,speed,ricochet,cloak,mines,cooldownReady,ownBullets,maxBullets}, enemies:[{id,x,y,angle,team,protected,shield}], allies:[…], bullets:[{x,y,vx,vy,own,dangerous}], powerups:[{x,y,type}], mines:[{x,y,own}], grid, walls }`.
  Enemies exclude dead, disconnected and cloaked (`t < tank.cloakUntil` and not revealed; fields may be undefined before Task 6 → treat as visible). Mines: only own/teammates', plus enemy mines within 80 px (the "shimmer"). Timers expressed as remaining seconds.
- `features.js`: `FEATURES_VERSION = 1`; `FEATURE_NAMES: string[]` (fixed order); `extractFeatures(view) -> Float32Array` of length `FEATURE_NAMES.length`. Candidate set per spec §7 (builder chooses exact items): own state, nearest 2 enemies (cos/sin of relative bearing to own heading, distance/1835, line-of-sight 0/1, present 0/1), 8 wall rays (distance/400, clamped), nearest 3 bullets (relative x,y /400, relative velocity /460, dangerous 0/1, present 0/1), nearest power-up (bearing cos/sin, distance, type one-hot), own power-up timers /8, cooldownReady, ownBullets/maxBullets. All values finite, roughly in [-1, 1].
  Also `hasLineOfSight(walls, x1,y1,x2,y2) -> bool` exported (used by rules policy).
- `findPath(grid, fromXY, toXY) -> [{x,y}] | null` — A* on `game.map.grid` (array of 18 rows × 32 numbers, `1` = wall, `0` = free; note `startMessage` sends rows joined as strings — bots use the numeric grid), 4-neighbour, returns cell-centre waypoints.
- `new BotController({ tankId, policy, decideEvery = 6 })`; `tick(game)`: on ticks where `game.tickCount % decideEvery === tankId % decideEvery` (spread load), builds view, `const {action, probs, label} = policy.decide(view, features, game.rng)`, stores `this.last = {action, probs, label}`, calls `game.setInput(tankId, actionToBits(action))`. Dead tank → input 0, no decide.
- Policy contract (all policies): `{ name, decide(view, features, rng) -> { action:int 0..17, probs?: Float32Array(18), label?: string } }`.

- [ ] **Step 1: Failing tests:**
  - every `i` in 0..17: `bitsToAction(actionToBits(i)) === i`; `actionToBits(i) & ~31 === 0`; `bitsToAction(KEY_LEFT|KEY_RIGHT|KEY_FIRE) === 1`.
  - view: enemy with `alive=false` absent; enemy with `cloakUntil = game.time + 5` absent; own tank's bullets flagged `own:true`; view has no `input` field anywhere (`JSON.stringify(view).includes('input') === false`).
  - features: length equals `FEATURE_NAMES.length`, all finite, names unique; same view → identical vector.
  - `findPath` on `generateMap(mulberry32(3))` from spawn 0 to spawn 1 returns non-null path whose cells are all free.
  - controller with policy always returning action 7 calls `setInput` only every 6 ticks and the tank's `input === actionToBits(7)`.
- [ ] **Step 2: Run** `node --test test/unit/bots-core.test.js` → FAIL.
- [ ] **Step 3: Implement** the five files.
- [ ] **Step 4: Run** → PASS; `npm test` PASS.
- [ ] **Step 5: Commit** `feat(bots): actions, fair view, features, pathfinding, controller`.

---

### Task 4: Rule-based policy (Rookie, Soldier) + level registry

**Files:**
- Create: `server/bots/policies/rules.js`, `server/bots/levels.js`
- Modify: `server/constants.js` (add `BOT_LEVELS`)
- Test: `test/unit/rules.test.js`

**Interfaces:**
- `constants.js`: `BOT_LEVELS: ['rookie','soldier','mirror','elite','adaptive']`, `BOT_LEVEL_LABELS: { rookie:'Rookie', soldier:'Soldat', mirror:'Spiegel', elite:'Elite', adaptive:'Adaptiv' }`, `BOT_DECIDE_EVERY: 6`.
- `createRulesPolicy({ reactionMs, aimNoise, fireMaxError, bounceShots, dodge, powerupChance }) -> Policy` (label `'Regeln'`). Presets in `levels.js`:
  rookie `{reactionMs:400, aimNoise:0.25, fireMaxError:0.3, bounceShots:false, dodge:false, powerupChance:0.5}`;
  soldier `{reactionMs:120, aimNoise:0.05, fireMaxError:0.08, bounceShots:true, dodge:true, powerupChance:1}`.
  Reaction delay = policy acts on a view buffered `reactionMs` ago (ring buffer of views). Behaviour: target nearest visible enemy with LOS → turn toward predicted position (lead by bullet travel time) + noise, fire when error < fireMaxError; no LOS → follow `findPath` to enemy or wanted power-up; `dodge` → if a `dangerous` bullet will pass within 30 px in < 0.6 s, move perpendicular; `bounceShots` → if no LOS, test the 4 axis-aligned single-wall reflections for a hit line and fire along it.
- `levels.js`: `createPolicy(level, { models, rng }) -> Policy` (`mirror`/`elite`/`adaptive` throw `Error('level not available')` until Task 10); `availableLevels() -> string[]` (Task 4: `['rookie','soldier']`).

- [ ] **Step 1: Failing tests** (use Game headless with `mulberry32`, controllers attached, no network):
  - `soldier kills stationary target`: Soldier bot vs. a tank with input 0 placed with LOS 400 px away → a `'kill'` event by the bot within 600 steps (10 s).
  - `soldier beats rookie`: 10 seeded 60-s FFA duels (seeds 1..10) → Soldier total kills > Rookie total kills × 1.5.
  - `rookie is slower`: in the stationary-target setup Rookie's first kill tick > Soldier's first kill tick (same seed).
  - Bot input always `& ~31 === 0` across a 60-s duel.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, `npm test` PASS. Tune presets only if tests fail; record final values in the commit message.
- [ ] **Step 5: Commit** `feat(bots): rule-based Rookie/Soldier policies and level registry`.

---

### Task 5: Bots in the lobby and in matches

**Files:**
- Modify: `server/room.js`, `client/lobby.js`, `client/index.html`, `client/style.css`, `client/render.js` (BOT tag)
- Test: `test/test.js` (new integration test block, same style)

**Interfaces:**
- Room gets `this.models = {}` (filled in Task 10) passed to `createPolicy`.
- Room player objects gain `kind: 'human'|'bot'`, `level` (bots only), `ws: null` for bots. Bot names `Bot <Label> <n>` e.g. `Bot Rookie 1`.
- Client→server messages (host only, lobby phase): `{t:'addBot', level}`, `{t:'removeBot', id}`, `{t:'botLevel', id, level}`. Invalid/unavailable level → `{t:'error', msg:'Diese Stufe ist noch nicht trainiert.'}`.
- `lobbyState()` adds per player `kind`, `level`, and top-level `botLevels: [{id, label, available}]`.
- Start: `min` counts all players (bots included) but requires ≥ 1 human. On start, room creates a `BotController` per bot (`createPolicy(level, {models: this.models, rng})`) and `game.addController` it.
- Human join when `players.size === MAX_PLAYERS` and ≥ 1 bot: newest bot removed, human joins. No bot when full → existing "Lobby voll" error.
- End rule: when no humans remain connected, game finishes with `'players'` (also in FFA with ≥ 2 bots).
- Start message `players[]` includes `kind`; client draws a small "BOT" label next to bot name tags.
- Lobby UI: in the player list card a "+ Bot" button (host only) with a level `<select>` (unavailable options disabled, tooltip "Noch nicht trainiert"); each bot row has a level select and ✕ (host only).

- [ ] **Step 1: Failing integration tests** (`test('Bots: …')`):
  - 1 human + `addBot soldier` → `start` succeeds; within 3 s state messages show the bot tank moving (position changes) and at least one `'shot'` event from the bot within 8 s.
  - non-host `addBot` ignored; `addBot mirror` → error message above.
  - 7 humans + 1 bot; 9th client joins → gets `joined`, bot gone from lobby.
  - 8 humans; `addBot` → refused (lobby unchanged).
  - match with 1 human + 2 bots; human disconnects → no further state messages after ≤ 500 ms, room phase back to `lobby`/`results`.
- [ ] **Step 2: Run** `npm test` → new tests FAIL.
- [ ] **Step 3: Implement** room + client.
- [ ] **Step 4: Run** `npm test` → PASS. Browser check: alone in lobby, add Rookie, start, play.
- [ ] **Step 5: Commit** `feat(lobby): add bots with levels, solo play`.

---

### Task 6: New power-ups — ricochet, mines, cloak (+ per-viewer state)

**Files:**
- Create: `server/game/mines.js`
- Modify: `server/constants.js`, `server/game/powerups.js`, `server/game/bullets.js`, `server/game/tanks.js`, `server/game/net.js`, `server/game/Game.js`, `server/room.js` (per-player state send), `client/render.js`, `client/hud.js`, `client/net.js`, `client/effects.js`
- Test: `test/unit/powerups.test.js`

**Interfaces / values:**
- `POWERUP_TYPES: ['shield','rapid','speed','ricochet','mine','cloak']`; `RICOCHET_BOUNCES: 3`; `MINES_PER_PICKUP: 3`; `MINE_ARM_TIME: 1`; `MINE_LIFETIME: 20`; `MINE_RADIUS: 10`; `MINE_SHIMMER_DIST: 80`; `CLOAK_DURATION: 5`; `CLOAK_REVEAL: 0.5`. Ricochet uses `POWERUP_DURATION` (8 s).
- Tank fields: `ricochetUntil`, `mines` (count), `cloakUntil`, `revealedUntil`. Bullet field `maxBounces` set at fire time.
- Down+fire with `mines > 0` → `dropMine(game, tank)` behind the tank (`BARREL_LENGTH` behind), consumes cooldown, no bullet. Mines: `{id, owner, team, x, y, born}`; arm after 1 s; enemy tank within `TANK_RADIUS+MINE_RADIUS` triggers → `hitTank` path (protection/shield apply), event `['mine', ownerId, x, y]`; expire after 20 s. Death clears carried mines and timers.
- Firing while cloaked sets `revealedUntil = t + 0.5`.
- `net.stateFor(game, viewerId)`: tanks cloaked & not revealed are omitted unless `viewerId` is owner or teammate; owner sees own tank with flag `8 = cloaked`. Mines included if own/teammate or within 80 px of viewer's tank (flag shimmer). New tank array fields appended: `ricochetRest, cloakRest, mines`. `u` type index uses new list. `room.broadcastPlayers` for state uses `game` `sendState(buildFor)` → per player `send(ws, JSON.stringify(buildFor(p.id)))`.
- Client: ricochet/mine/cloak icons + HUD timers + mine count; own cloaked tank drawn at 40 % opacity; enemy mines as faint shimmer; own mines as small discs; mine explosion effect.

- [ ] **Step 1: Failing unit tests:**
  - ricochet: bullet fired with ricochet survives 3 bounces and dies on the 4th (bounce events count 3).
  - mine: pickup → `mines === 3`; down+fire drops mine, no bullet; enemy driving over an armed mine dies (kill event, killer = owner); over an unarmed mine (age < 1 s) survives; own tank never triggers own mine; after 20 s mine gone.
  - cloak: `stateFor(enemyId)` lacks cloaked tank; `stateFor(ownerId)` has it with flag 8; after firing, enemy sees it for 0.5 s; `buildView` for enemy bot excludes it.
  - shield absorbs a mine.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm test` → PASS (update the existing power-up integration test if it assumes 3 types). Browser check of icons/HUD.
- [ ] **Step 5: Commit** `feat(game): ricochet, mine and cloak power-ups with per-viewer state`.

---

### Task 7: Survival mode

**Files:**
- Create: `server/game/modes/survival.js`
- Modify: `server/game/modes/index.js`, `server/room.js`, `server/constants.js`, `client/lobby.js`, `client/index.html`, `client/hud.js`, `client/lobby.js` results rendering
- Test: `test/unit/survival.test.js`, one integration test in `test/test.js`

**Interfaces / values:**
- `SURVIVAL_LIVES: 3`, `SURVIVAL_BREAK: 5`. Settings `mode: 'survival'` accepted by `changeSettings`; kills/time settings ignored (lobby hides them; shows hint "Überlebe so viele Wellen wie möglich").
- Mode: humans team 0, bots team 1. `minHumans 1`, `minPlayers 1`; lobby bots are **not** used in survival (hint in lobby: "Im Überlebensmodus kommen die Bots in Wellen."). Wave n (1-based) spawns `min(1 + n, 7 - humans)` bots; level per wave: 1–2 rookie, 3–4 soldier, 5+ alternate soldier/mirror/elite using only `availableLevels()`. Bots get ids from a high range (1000+), names `Welle <n> · <Label>`, joined via a `game.addTank(spec)` method added to `Game` (also used by tests). Bots don't respawn (`shouldRespawn` false for bots). Humans: respawn while `lives > 0`; at 0 lives stay dead (spectate). Wave cleared → event `['wave', n+1, breakSeconds]`, after 5 s next wave; one random power-up spawns at each break. End `reason 'survival'` when all humans out of lives or disconnected.
- Result adds `waves` (highest wave reached) and per-human `kills`. State message adds `sv: {wave, lives:{[humanId]:n}, nextIn}`.
- HUD shows "Welle n", lives as hearts, break countdown. Results title "Welle n erreicht".

- [ ] **Step 1: Failing tests:** wave 1 spawns 2 bots (1 human); killing all bots (set `alive=false` via `kill`) → after 5 s wave 2 with 3 bots; human with 3 deaths does not respawn; game ends with reason `'survival'` and `waves`; with 4 humans wave 5 spawns `min(6, 3) = 3` bots; no friendly fire between humans. Integration: 1 human starts survival without lobby bots.
- [ ] **Step 2–4:** run FAIL → implement → `npm test` PASS; browser check.
- [ ] **Step 5: Commit** `feat(game): survival mode with bot waves`.

---

### Task 8: Match recorder

**Files:**
- Create: `server/recording/Recorder.js`
- Modify: `server/room.js` (attach recorder, lobby toggle), `client/lobby.js`, `client/index.html`, `.gitignore` (`data/`)
- Test: `test/unit/recorder.test.js`

**Interfaces:**
- `new Recorder({ dir, game, players, settings, sampleEvery = 6, clock = Date })`; `start()`; `stop(result?)`; writes `dir/YYYY-MM-DD_HH-MM-SS_<mode>.jsonl` via an append `fs.WriteStream`; creates `dir` recursively. Write errors are caught and logged once (`console.warn`), the match continues.
- Line types (each line one JSON object with field `type`):
  - `header`: `{type:'header', version:1, featuresVersion, featureNames, settings, startedAt, map:{grid, spawns}, players:[{id,name,kind,level,team,colorIndex}], consts:{TICK_RATE, sampleEvery}}`
  - `snap`: `{type:'snap', t, tick, tanks:[{id,x,y,angle,alive,protected,shield,rapid,speed,ricochet,cloak,mines,revealed,kills,deaths}], bullets:[{id,owner,x,y,vx,vy,bounces,maxBounces}], powerups:[{id,x,y,type}], mines:[{id,owner,team,x,y,armed}]}`
  - `sample`: one per alive connected tank per sample tick: `{type:'sample', t, tank, kind, level, name, action, keys, feat:[…]}` — `feat` from `extractFeatures(buildView(game, tank))`, `keys` = tank.input, `action = bitsToAction(keys)`.
  - `event`: `{type:'event', t, name:'kill'|'pick'|'shot'|'spawn'|'wave', data:{…}}`
  - `result`: `{type:'result', …game end result}`
- Room: `settings.record` (default `true`), host toggle "Spiel aufzeichnen" in settings card; directory `path.join(__dirname,'..','data','recordings')`, overridable via `createServer({recordDir})` for tests. Recorder hooked via `game.on('tick')`.

- [ ] **Step 1: Failing tests** (headless Game + Recorder to a tmp dir): file has header first, `result` last; sample count ≈ ticks/6 × alive tanks (±1 per tank); every `feat` length equals `featureNames.length`; `action === bitsToAction(keys)`; a kill produces an `event` line with killer/victim; `stop()` without result leaves valid JSONL (every line parses); unwritable dir → no throw.
- [ ] **Step 2–4:** FAIL → implement → `npm test` PASS.
- [ ] **Step 5: Commit** `feat(recording): JSONL match recorder with world snapshots`.

---

### Task 9: Headless runner

**Files:**
- Create: `server/headless/runner.js`, `test/fixtures/fixture_recording.jsonl` (generated in Step 4)
- Modify: `package.json` (script `"headless": "node server/headless/runner.js"`)
- Test: `test/unit/headless.test.js`

**Interfaces (JSON lines on stdin; one JSON response line per command on stdout; logs to stderr only):**
- `{"cmd":"match","seed":1,"mode":"ffa"|"teams"|"survival","seconds":120,"bots":[{"policy":"rules","level":"soldier"}|{"policy":"mlp","model":{…model JSON…}, "greedy":true}|{"policy":"level","level":"mirror"}]}` → `{"ok":true,"result":{"duration":…, "bots":[{"index":0,"kills":…,"deaths":…,"shots":…,"hits":…}], "winner":…}}`
- `{"cmd":"record", …same as match…, "out":"path.jsonl"}` → as match + `"file"`.
- `{"cmd":"refeaturize","in":"a.jsonl","out":"b.jsonl"}` → rebuilds every `sample.feat` (and header `featureNames`/`featuresVersion`) from the preceding `snap` line using current `features.js` (reconstruct a minimal game-like object from the snapshot for `buildView`) → `{"ok":true,"samples":n}`.
- `{"cmd":"quit"}` → exits 0. Unknown command / bad JSON → `{"ok":false,"error":"…"}`, keep running.
- Runs `game.step(1/60)` in a loop; `game.rng = mulberry32(seed)`; bots get ids 1..n, names `Bot <Label> <n>` (Labels from `BOT_LEVEL_LABELS`, `Modell` for inline mlp). Team mode alternates teams. In survival mode the listed bots are the humans' stand-ins (kind `human`), waves come from the mode.

- [ ] **Step 1: Failing tests** (spawn the runner with `child_process.spawn`):
  - same `match` command twice → identical results (determinism).
  - 4 Soldier bots, 60 s match completes in < 1.2 s wall time (≥ 50× real time).
  - bad JSON line → `ok:false`, next command still answered.
  - `record` then `refeaturize` → output file has same number of samples and identical `feat` values (features unchanged).
- [ ] **Step 2–3:** FAIL → implement.
- [ ] **Step 4: Generate fixture:** `record` seed 1, ffa, 20 s, rookie vs soldier → `test/fixtures/fixture_recording.jsonl` (commit it; used by Python tests).
- [ ] **Step 5: Run** `npm test` → PASS. **Commit** `feat(headless): JSON-lines simulation runner for Python`.

---

### Task 10: MLP policy, Mirror/Elite levels, Adaptive

**Files:**
- Create: `server/bots/policies/mlp.js`, `server/bots/policies/adaptive.js`, `test/fixtures/mlp_tiny.json`
- Modify: `server/bots/levels.js`, `server/room.js` (load models at startup, `models/` dir, reload on each lobby state build is not needed — load at server start and when a match starts), `server/headless/runner.js` (`policy:"level"` uses same registry)
- Test: `test/unit/mlp.test.js`, `test/unit/adaptive.test.js`

**Interfaces:**
- Model JSON (produced by Python Task 13): `{format:'tank-mlp', version:1, featuresVersion, features:[names], mean:[…], std:[…], layers:[{W:[[out×in]], b:[out], activation:'relu'|'softmax'}], actions:18, meta:{name, trainedAt, …}}`.
- `loadModel(pathOrObject) -> Model | null` — returns `null` (and `console.warn` in German) when file missing, JSON invalid, `format` wrong, or `features` not a subset of `FEATURE_NAMES` (lookup by name, so a reordered/extended `features.js` still works).
- `createMlpPolicy(model, { temperature = 0.5, greedy = false, label })` → `decide` computes `x = (f[idx] - mean)/std`, forward pass, softmax probs; greedy → argmax, else sample with temperature using `rng`. Returns `{action, probs, label}`.
- `levels.js`: `loadModels(dir) -> {mirror, elite}`; `availableLevels(models)` includes `mirror`/`elite` only when loaded, `adaptive` always (it can fall back to rookie/soldier). Mirror = temperature 0.5; Elite = greedy.
- `createAdaptivePolicy({ models, rng, getStats })`: ladder `rookie→soldier→mirror→elite` (skipping unavailable); starts at `soldier`; every 30 s game time reads `getStats()` → `{botKills, botDeaths, humanKills, humanDeaths}` for the last 60 s (computed by the BotController from `game.on('kill')` events with timestamps); humans lead by ≥ 2 net → step up, bot leads by ≥ 2 → step down. `label` = `'Adaptiv: <Label>'`.

- [ ] **Step 1: Fixture & failing tests:** hand-make `mlp_tiny.json` (3 features chosen from `FEATURE_NAMES`, hidden 4 relu, 18 softmax; small integer-ish weights) and put the expected 18 probabilities for a given feature vector in `meta.expected` (compute once with a tiny script, assert to 1e-6). Tests: forward pass matches `meta.expected`; probs sum to 1; greedy picks argmax; missing file / bad JSON / unknown feature name → `null`, no throw; `availableLevels({})` = `['rookie','soldier','adaptive']`; with a mirror model → includes `'mirror'`. Adaptive: fake stats with humans +2 → level goes soldier→mirror (when available) else elite or stays; bot +2 → rookie; never leaves the ladder.
- [ ] **Step 2–3:** FAIL → implement. Server start logs which models were loaded.
- [ ] **Step 4: Run** `npm test` → PASS. Lobby: Mirror/Elite options greyed with "Noch nicht trainiert" when `models/` empty (browser check).
- [ ] **Step 5: Commit** `feat(bots): MLP policy, Mirror/Elite levels and Adaptive`.

---

### Task 11: Bot brain overlay

**Files:**
- Create: `client/brain.js`
- Modify: `server/room.js` (message `{t:'brain', on:bool}` per client), `server/game/net.js` (`br` field), `client/input.js` (key B, not sent as game input), `client/render.js` (call brain draw), `client/index.html` (help text "B: Bot-Gehirn")
- Test: integration test in `test/test.js`

**Interfaces:**
- Room tracks `brainViewers` count; `game.brainEnabled = brainViewers > 0`. When enabled, state gets `br: [[botTankId, action, conf, label]]` where `conf = probs[action]` rounded to 2 decimals or `-1` for rules policies; `label` string from policy (`'Regeln'`, `'Spiegel'`, `'Adaptiv: Elite'`).
- `TankGame.brain.draw(g, tanks, br)` draws five key indicators (← → ↑ ↓ ●) lit per `actionToBits` logic re-implemented client-side from the action index formula in Task 3, a confidence bar (hidden when -1) and the label, above each bot.

- [ ] **Step 1: Failing test:** 1 human + 1 bot match: no `br` in states by default; after `{t:'brain',on:true}` states contain `br` with one entry for the bot id, `action` in 0..17; after `on:false` → `br` absent.
- [ ] **Step 2–4:** FAIL → implement → `npm test` PASS; browser check pressing B.
- [ ] **Step 5: Commit** `feat(client): bot brain overlay`.

---

### Task 12: Python package — setup, config, loading, exploration helpers

**Files:**
- Create: `ml/requirements.txt`, `ml/pytest.ini`, `ml/tankml/__init__.py`, `ml/tankml/config.py`, `ml/tankml/io.py`, `ml/tankml/explore.py`, `ml/scripts/generate_bot_data.py`, `ml/tests/test_io.py`, `ml/tests/test_explore.py`, `ml/tests/conftest.py`

**Interfaces:**
- `config.py`: `REPO_ROOT`, `RECORDINGS_DIR = REPO_ROOT/'data'/'recordings'`, `MODELS_DIR = REPO_ROOT/'models'`, `OWNER_NAME = 'Spieler'` (placeholder; German comment tells the owner to set their in-game name), `RUNNER_CMD = ['node', str(REPO_ROOT/'server/headless/runner.js')]`, `ACTION_COUNT = 18`, `ACTION_LABELS` (German names, e.g. `'links+vor+Feuer'`, same index formula as Task 3).
- `io.py`: `@dataclass Recording: path, header: dict, samples: pd.DataFrame, snaps: list[dict], events: pd.DataFrame, result: dict|None`. `load_recording(path) -> Recording` — skips unparsable trailing line with a `warnings.warn`, `result=None` if missing; samples columns: `match, t, tank, name, kind, level, action, keys` + one column per feature name. `load_all(dir=RECORDINGS_DIR) -> (list[Recording], pd.DataFrame all_samples)`; empty dir → empty frame with the right columns.
- `explore.py`: `summary_table(recs) -> pd.DataFrame` (per match: date, mode, players, duration, samples per kind); `action_distribution(df, by='kind') -> pd.DataFrame`; `plot_action_distribution(df, ax)`, `plot_position_heatmap(recs, name, ax)`, `plot_feature_hist(df, feature, by, ax)` — German titles/labels; `quality_report(df) -> dict` (NaN count, duplicate rows, idle share, samples per match).
- `generate_bot_data.py`: CLI `--matches N --seconds S --out DIR`; drives runner `record` with Rookie/Soldier mixes and seeds; prints German progress.
- `conftest.py` fixture `fixture_path` → `REPO_ROOT/test/fixtures/fixture_recording.jsonl`.

- [ ] **Step 1: Failing tests:** load fixture → header has `featureNames`, samples non-empty, feature columns == header names, `result` not None; truncated copy (last line cut mid-JSON) loads with warning and `result is None`; `load_all(empty_tmp)` returns empty frame; `summary_table` one row; `action_distribution` sums to 1 per group; `quality_report` keys present.
- [ ] **Step 2: Run** `cd ml && python -m pytest -q` → FAIL.
- [ ] **Step 3: Implement.** **Step 4:** PASS. Also run `python ml/scripts/generate_bot_data.py --matches 2 --seconds 30 --out /tmp/x` → two files.
- [ ] **Step 5: Commit** `feat(ml): Python package setup, recording loader, exploration helpers`.

---

### Task 13: Data preparation, Mirror model, export

**Files:**
- Create: `ml/tankml/prepare.py`, `ml/tankml/model.py`, `ml/tankml/export.py`, `ml/scripts/train_mirror.py`, `ml/tests/test_prepare.py`, `ml/tests/test_model_export.py`

**Interfaces:**
- `prepare.py`:
  - `select_owner(df, owner=OWNER_NAME) -> df` — human rows with `name == owner`; none → `ValueError(f"Keine Daten für Spieler '{owner}'. Gefundene Namen: {…}")`.
  - `clean(df) -> df` — drops rows where own `alive` feature is 0 or spawn-protected, drops idle streaks (action 0 for > 2 s consecutive within a match/tank, keep first 0.5 s), drops NaN.
  - `select_features(df, names=None) -> list[str]` — default: all header features minus near-constant (std < 1e-6).
  - `split_by_match(df, test=0.2, val=0.1, seed=0) -> (train, val, test)` — no match id appears in two splits.
  - `fit_scaler(train, features) -> (mean, std)` (std floor 1e-6); `class_weights(y) -> dict`.
  - `build_dataset(df_owner, df_bots=None, bot_weight=0.3, …) -> Dataset(X_train, y_train, w_train, X_val, y_val, X_test, y_test, features, mean, std)`.
- `model.py`: `baseline_majority(y_train, y_test) -> float`; `train_mlp(ds, hidden=(64,64), max_iter=200, seed=0) -> MLPClassifier` (`early_stopping` via val set handled manually: train, report val accuracy); `evaluate_classifier(clf, X, y) -> {'accuracy', 'top3', 'confusion'}`. Sample weights: sklearn MLP doesn't accept `sample_weight` in older versions — if unsupported, resample rows by weight (seeded).
- `export.py`: `export_mlp(clf, features, mean, std, path, meta) -> dict` writing the Task 10 model JSON (`W` as out×in = `coefs_[i].T`, last activation `softmax`, hidden `relu`, `actions: 18`; if the classifier saw fewer than 18 classes, expand the last layer to 18 rows with bias −30 for missing actions). `load_exported(path) -> dict`; `forward(model, x) -> np.ndarray` (numpy reference forward pass).
- `train_mirror.py`: CLI `--owner NAME --with-bots --out models/mirror.json`; prints German metrics.

- [ ] **Step 1: Failing tests:** `select_owner` on fixture with the default `OWNER_NAME` (fixture has no human rows) raises ValueError listing names; `split_by_match` has disjoint match ids; scaler std > 0; train on fixture bot samples (treat bot name as owner for the test) → accuracy > baseline_majority − 0.05 (smoke); export → `forward(model, x)` equals `clf.predict_proba` mapped to 18 actions within 1e-6; `forward` on `test/fixtures/mlp_tiny.json` with its `meta` input equals `meta.expected` (parity with Node, 1e-6); exported model runs in the headless runner: `{"cmd":"match", bots:[{policy:"mlp", model}, {policy:"rules", level:"rookie"}], seconds:10}` → `ok:true`.
- [ ] **Step 2–4:** FAIL → implement → `python -m pytest -q` PASS.
- [ ] **Step 5: Commit** `feat(ml): data preparation, Mirror MLP training and export`.

---

### Task 14: Self-play evolution (Elite)

**Files:**
- Create: `ml/tankml/sim.py`, `ml/tankml/evolve.py`, `ml/scripts/train_elite.py`, `ml/tests/test_sim_evolve.py`

**Interfaces:**
- `sim.py`: `class Simulator` (context manager) — starts `RUNNER_CMD` with pipes; `match(bots: list[dict], seed:int, seconds:int=120, mode='ffa') -> dict`; `record(...)`; `refeaturize(inp, out) -> int`; `close()`. Raises `RuntimeError` with runner stderr tail on `ok:false` or dead process. Optional `workers:int` via `SimulatorPool(n)` with `map(list_of_jobs) -> list[result]` (multiprocessing of several runner processes).
- `evolve.py`: weights ↔ flat vector: `flatten(model) -> np.ndarray`, `unflatten(model, vec) -> model`. `fitness(model, sim, opponents, seeds) -> float` = mean over duels of `kills − deaths + 0.2·hits/max(shots,1)`; opponents: Soldier, Mirror, current best Elite. `evolve(start_model, sim, generations=30, population=16, sigma=0.05, elite_frac=0.25, seeds_per_eval=4, seconds=60, rng_seed=0, on_generation=callback) -> (best_model, history: list[dict])` — simple (μ, λ) evolution strategy / CEM: sample population around mean with Gaussian noise σ, evaluate, new mean = average of top `elite_frac`, keep all-time best. Each generation: `on_generation(gen, best_model, stats)`; history row `{gen, best, mean, std}`.
- `train_elite.py`: CLI `--start models/mirror.json --generations 30 --population 16 --workers 4`; writes `models/elite_gen_<n>.json` each generation and `models/elite.json` (best), plus `models/elite_history.json`.

- [ ] **Step 1: Failing tests:** `unflatten(m, flatten(m))` equals `m` (all layers, 1e-12); `Simulator.match` with two rookies returns kills/deaths per bot; dead runner raises RuntimeError; `evolve` with 2 generations, population 4, seconds 10 on a tiny model returns history of length 2 and a model whose JSON `format` is `'tank-mlp'`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(ml): self-play evolution for the Elite bot`.

---

### Task 15: Evaluation, progress.json and progress page

**Files:**
- Create: `ml/tankml/evaluate.py`, `ml/scripts/evaluate.py`, `ml/tests/test_evaluate.py`, `client/progress.html`, `client/progress.js`
- Modify: `server/index.js` (route `/data/progress.json` → `models/progress.json`, 404 JSON `{}` with German message if missing; `/progress` → `progress.html`), `client/index.html` (lobby link "Fortschritt der Bots")
- Test: `test/test.js` integration (route), pytest

**Interfaces:**
- `evaluate.py`: `tournament(sim, entrants: dict[name, botspec], seeds, seconds=120) -> pd.DataFrame` (pairwise win rates, wins/losses/draws); `wilson_ci(wins, n, z=1.96) -> (lo, hi)`; `owner_vs_levels(recs, owner) -> pd.DataFrame` (per match date & opponent level: owner K/D); `build_progress(...) -> dict`; `write_progress(dict, path=MODELS_DIR/'progress.json')`.
- `progress.json` schema: `{generatedAt, matchesRecorded, hoursPlayed, mirror:{accuracy, top3, baseline}, generations:[{gen, best, mean}], winRates:[{entrant, vsSoldier, vsSoldierCI:[lo,hi], vsMirror, vsMirrorCI}], ownerKd:[{date, level, kd}], criteria:{mirrorTarget:0.6, eliteTarget:0.6, mirrorMet:bool, eliteMet:bool}}`.
- Progress page: German, existing dark glass style; hand-drawn SVG line chart (Elite fitness per generation), bar chart (win rates with CI whiskers), KPI tiles (matches, hours, Mirror accuracy vs. baseline), line chart owner K/D per level over time; empty state "Noch keine Auswertung – führe Notebook 05 aus."

- [ ] **Step 1: Failing tests:** `wilson_ci(5,10)` ≈ (0.237, 0.763) ±0.001; `wilson_ci(0,0)` = (0,1); tournament with rookie vs soldier (seeds 1..4, 30 s) returns a row for each pair; `write_progress` round-trips; integration: GET `/data/progress.json` with no file → 404 with JSON body; with a file in a temp models dir (`createServer({modelsDir})`) → 200 and same JSON; GET `/progress` → 200 HTML.
- [ ] **Step 2–4:** FAIL → implement → both test suites PASS; browser check of the page with a sample `progress.json` and with none.
- [ ] **Step 5: Commit** `feat: evaluation, progress.json and progress page`.

---

### Task 16: Six German CRISP-DM notebooks

**Files:**
- Create: `ml/notebooks/_build.py`, `ml/notebooks/01_business_understanding.ipynb`, `02_data_understanding.ipynb`, `03_data_preparation.ipynb`, `04_modeling.ipynb`, `05_evaluation.ipynb`, `06_deployment.ipynb`
- Test: `ml/tests/test_notebooks.py`

**Content (German prose; code calls `tankml`, no logic duplicated in notebooks):**
- 01: Ziel, Erfolgskriterien (60 % Übereinstimmung Mirror; Elite ≥ 60 % Siege gegen Soldat und Mirror; Ziele, keine harten Grenzen), Rahmenbedingungen, Projektplan, Datenquellen.
- 02: Aufnahmen laden, `summary_table`, Aktionsverteilung Besitzer vs. Bots, Positions-Heatmap, Merkmals-Histogramme, `quality_report`, Fazit.
- 03: Besitzer auswählen, Bereinigung (mit Vorher/Nachher-Zahlen), Merkmalsauswahl, Aufteilung nach Partien (Begründung: kein Datenleck), Skalierung, Klassengewichte, optional Bot-Daten.
- 04: Baseline, MLP Mirror trainieren, Lernkurve; Abschnitt Elite: Evolution starten (Parameter klein im Notebook, Hinweis auf `train_elite.py` für lange Läufe), Fitness pro Generation plotten.
- 05: Genauigkeit/Top-3/Konfusionsmatrix auf Testpartien, Turnier Rookie/Soldat/Mirror/Elite-Generationen mit Konfidenzintervallen, Besitzer-K/D gegen Stufen, Abgleich mit Erfolgskriterien, `write_progress`.
- 06: Export `mirror.json`/`elite.json`, Prüfung mit Headless-Lauf, wie der Server die Modelle lädt, Spielen gegen die Stufen, Ausblick.
- Each notebook starts with a setup cell adding `ml/` to `sys.path` and a parameter cell (`OWNER_NAME`, `QUICK = False`); when `QUICK` or no owner data exists, notebooks fall back to bot data / fixture with a visible German note.

- [ ] **Step 1: Failing test:** `test_notebooks.py` executes each notebook with `nbconvert`'s `ExecutePreprocessor` (timeout 600, env `TANKML_QUICK=1` read by the parameter cell, recordings dir pointed at a tmp dir filled by `generate_bot_data` with 3×30 s matches) → no errors; each notebook's first cell is markdown containing its phase name in German.
- [ ] **Step 2:** FAIL. **Step 3:** write `_build.py` (nbformat) that generates the six notebooks; run it; commit generated `.ipynb` without outputs. **Step 4:** `python -m pytest -q` PASS.
- [ ] **Step 5: Commit** `feat(ml): German CRISP-DM notebooks 01–06`.

---

### Task 17: README, end-to-end check

**Files:**
- Modify: `README.md` (German), `.gitignore` (`data/`, `ml/.venv/`, `__pycache__/`, `.ipynb_checkpoints/`), `package.json` (scripts `"ml:test": "cd ml && python -m pytest -q"`)

- [ ] **Step 1: README sections (German):** Bots & Schwierigkeitsstufen (Tabelle), Überlebensmodus, neue Power-ups (Abprall, Minen mit ↓+Leertaste, Tarnung), Bot-Gehirn (Taste B), Aufzeichnung (wo die Dateien liegen, Schalter in der Lobby), Python einrichten (`python3 -m venv ml/.venv`, `pip install -r ml/requirements.txt`, `OWNER_NAME` setzen), CRISP-DM-Ablauf (Notebooks 01–06 der Reihe nach; Skripte für lange Läufe), Fortschrittsseite, aktualisierte Projektstruktur.
- [ ] **Step 2: End-to-end run:** `npm test` PASS; `npm run ml:test` PASS; `python ml/scripts/generate_bot_data.py --matches 4 --seconds 60 --out data/recordings`; `python ml/scripts/train_mirror.py --owner "Bot Soldat 1"` (bot name as stand-in) → `models/mirror.json`; `python ml/scripts/train_elite.py --generations 2 --population 4` → `models/elite.json`; `python ml/scripts/evaluate.py` → `models/progress.json`; `npm start`, lobby shows Spiegel/Elite enabled, solo match vs. each level runs, `/progress` shows charts. Then **delete the stand-in models and data** (`models/*.json`, `data/`) so the owner starts clean.
- [ ] **Step 3: Commit** `docs: README for bots, survival, recording and the Python pipeline`.
