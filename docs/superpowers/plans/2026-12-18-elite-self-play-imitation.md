# Elite Self-Play Imitation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Train Elite by reward-weighted imitation of its own self-play (rounds with a benchmark gate) instead of weight evolution, and show the per-round learning curve.

**Architecture:** New module `ml/tankml/selfplay.py` (credit, weights, self-play round, benchmark, gate, loop) on top of the existing headless runner (`Simulator`/`SimulatorPool`), `load_all`/`clean`, `build_dataset`, `train_mlp`, `export_mlp`. `train_elite.py`, notebook 04/01/05, `evaluate.py` and the progress page switch to it. `evolve.py` stays untouched for the documented first attempt.

**Tech Stack:** Python 3 (numpy, pandas, scikit-learn, pytest), Node headless runner, vanilla JS progress page.

**Spec:** `docs/superpowers/specs/2026-12-18-elite-self-play-imitation-design.md`

## Global Constraints

- All ML work in Python; notebook text and user-facing messages in **German**.
- No new dependencies (no PyTorch/gym). scikit-learn MLP via existing `train_mlp` (alpha default 3.0, sample weights).
- Never write into `data/recordings`; self-play recordings go to a `tempfile.TemporaryDirectory`. Outputs only in the given out dir (default `models/`).
- Learner plays sampled at temperature 1 (runner default; never `greedy`).
- Credit: `HALF_LIFE = 1.0` s, `WINDOW = 3.0` s, events with `t < t_e ≤ t + WINDOW`, `+1` kill by learner, `−1` learner death (any killer incl. itself).
- Weights: `A = G − mean(G)`, `w = clip(exp(A / BETA), 0, W_MAX)`, `BETA = 0.5`, `W_MAX = 20`.
- Training share: self-play rows scaled to `SELF_SHARE = 0.5` of total training weight; owner val/test matches never trained on; owner mirrored variants included as in Mirror training.
- Replay: self-play rows of the last `KEEP_ROUNDS = 3` rounds, each with its own round's weights.
- Gate: accept iff `score(candidate) ≥ score(current)` and candidate shots/match within `[0.5×, 3×]` the owner's rate (scaled to match length). `score` = mean of win rate vs Soldier and vs Mirror, draw = ½.
- Defaults: `ROUNDS = 10`, `MATCHES = 200`, `SECONDS = 60`, `BENCH = 40`.
- Self-play opponents rotate evenly: Rookie, Soldier, Mirror, last accepted Elite.
- History rows: `{round, vsSoldier, vsMirror, kd, shotsPerMatch, accepted}`; round 0 = start model (Mirror) benchmark. Per-round files `elite_round_N.json` (replace `elite_gen_N.json`).
- Old `elite_history.json` files with `gen/best/mean` keep working on the progress page.

## Review Focus

1. Interrupt (Ctrl+C) during a round → the best **accepted** model is saved, temp dirs vanish, exit 130 (pinned in Task 5).
2. A round where nobody kills anyone (all `G = 0`) → all weights exactly 1, no NaN/inf (pinned in Task 1).
3. Learner has no usable samples in a round (e.g. 1 s matches, always dead/spawn-protected) → round recorded as not accepted with a note, loop continues (pinned in Task 3).
4. Owner name has no recordings → German error naming the found names, before any self-play starts (pinned in Task 5).
5. Self-play match ids must never collide with owner match ids (otherwise split/aug filters mix them) → ids prefixed `sp_r{round}_` (pinned in Task 2).

---

### Task 1: Credit and weights

**Files:**
- Create: `ml/tankml/selfplay.py`
- Test: `ml/tests/test_selfplay.py`

**Interfaces:**
- Produces: constants `HALF_LIFE=1.0, WINDOW=3.0, BETA=0.5, W_MAX=20.0, SELF_SHARE=0.5, KEEP_ROUNDS=3, ROUNDS=10, MATCHES=200, SECONDS=60, BENCH=40`;
  `credit(t: np.ndarray, events: list[tuple[float, float]], half_life=HALF_LIFE, window=WINDOW) -> np.ndarray` (events = `(t_e, sign)` already filtered to the learner);
  `learner_events(events_df: pd.DataFrame, tank: int) -> list[tuple[float, float]]` (from a `Recording.events` frame: kill with `killer == tank` and `victim != tank` → +1; `victim == tank` → −1);
  `round_weights(G: np.ndarray, beta=BETA, w_max=W_MAX) -> np.ndarray`.

- [ ] **Step 1: Write the failing tests**

```python
def test_credit_kill_before_and_window():
    t = np.array([0.0, 2.0, 2.9, 3.0, 3.5])
    G = credit(t, [(3.0, +1.0)])
    assert G[0] == pytest.approx(0.5 ** 3.0)          # 3 s before, inside window (t_e <= t+3)
    assert G[1] == pytest.approx(0.5)                 # 1 s before
    assert G[3] == 0 and G[4] == 0                    # event not strictly after t
def test_credit_death_negative_and_sums():
    G = credit(np.array([0.0]), [(1.0, +1.0), (2.0, -1.0)])
    assert G[0] == pytest.approx(0.5 - 0.25)
def test_learner_events_only_own():
    ev = pd.DataFrame({'t': [1, 2, 3, 4], 'name': ['kill', 'kill', 'kill', 'shot'],
                       'data': [{'victim': 2, 'killer': 1}, {'victim': 1, 'killer': 2},
                                {'victim': 1, 'killer': 1}, {'tank': 1}]})
    assert learner_events(ev, 1) == [(1, 1.0), (2, -1.0), (3, -1.0)]
    assert learner_events(ev, 3) == []
def test_round_weights_zero_advantage_and_clip():
    assert np.array_equal(round_weights(np.zeros(5)), np.ones(5))
    w = round_weights(np.array([0.0, 0.0, 10.0, -10.0]))
    assert np.all(np.isfinite(w)) and w.max() == 20.0 and w.min() >= 0
```

- [ ] **Step 2: Run to verify failure** — `cd ml && .venv/bin/python -m pytest -q tests/test_selfplay.py` → collection error (module missing).
- [ ] **Step 3: Implement** the four functions in `ml/tankml/selfplay.py` (German module docstring; vectorised numpy for `credit`).
- [ ] **Step 4: Run** the same command → 4 passed.
- [ ] **Step 5: Commit** `feat(ml): credit and weights for Elite self-play`.

### Task 2: Record jobs in the pool, `build_dataset` with weighted rows, self-play round

**Files:**
- Modify: `ml/tankml/sim.py` (`Simulator.map`: a job with key `out` calls `record`, else `match`)
- Modify: `ml/tankml/prepare.py` (`META_COLUMNS` gains `'weight'`; `build_dataset(..., df_weighted=None, weighted_share=None)`)
- Modify: `ml/tankml/selfplay.py`
- Test: `ml/tests/test_selfplay.py`, `ml/tests/test_sim_evolve.py`, `ml/tests/test_prepare.py`

**Interfaces:**
- Consumes: Task 1 functions; `load_all(dir)`, `clean(df)`.
- Produces:
  `SimulatorPool.map(jobs)` / `Simulator.map(jobs)` accept `{'bots', 'seed', 'seconds', 'out'}` record jobs (results like `record`);
  `build_dataset(df_owner, df_bots=None, bot_weight=0.3, test=0.2, val=0.1, seed=0, balance=False, df_aug=None, aug_weight=1.0, df_weighted=None, weighted_share=None)` — `df_weighted` rows carry a `weight` column, join **train only**, and if `weighted_share` is given are rescaled so their weight sum is `weighted_share` of the final train weight sum;
  `opponent_pool(mirror: dict, elite: dict) -> list[dict]` = `[rookie rules, soldier rules, {'policy':'mlp','model':mirror}, {'policy':'mlp','model':elite}]`;
  `play_round(model: dict, mirror: dict, sim, round_no: int, matches=MATCHES, seconds=SECONDS, seed=0, half_life=HALF_LIFE, window=WINDOW, beta=BETA, w_max=W_MAX) -> pd.DataFrame` — cleaned learner rows with columns as `load_all` plus `weight`; `match` = `f'sp_r{round_no}_{i}'`; empty frame if no usable rows.

- [ ] **Step 1: Write the failing tests**

```python
def test_pool_runs_record_jobs(tmp_path):            # test_sim_evolve.py
    jobs = [{'bots': [{'policy': 'rules', 'level': 'rookie'}] * 2, 'seed': s, 'seconds': 5,
             'out': str(tmp_path / f'{s}.jsonl')} for s in (1, 2, 3)]
    with SimulatorPool(2) as pool:
        res = pool.map(jobs)
    assert [r['file'] for r in res] == [j['out'] for j in jobs] and all(Path(j['out']).is_file() for j in jobs)
def test_build_dataset_weighted_rows_train_only_with_share(df):   # test_prepare.py
    extra = df.copy(); extra['match'] = 'sp_' + extra['match']; extra['weight'] = 2.0
    ds = build_dataset(df, seed=0, df_weighted=extra, weighted_share=0.5)
    plain = build_dataset(df, seed=0)
    assert len(ds.y_val) == len(plain.y_val) and len(ds.y_test) == len(plain.y_test)
    n_extra = len(ds.y_train) - len(plain.y_train)
    assert ds.w_train[-n_extra:].sum() == pytest.approx(0.5 * ds.w_train.sum())
    assert 'weight' not in ds.features
def test_play_round_rows_ids_and_weights(tiny_mirror):            # test_selfplay.py
    with SimulatorPool(2) as pool:
        rows = play_round(tiny_mirror, tiny_mirror, pool, round_no=3, matches=4, seconds=20, seed=1)
    assert len(rows) and rows['match'].str.startswith('sp_r3_').all()
    assert np.isfinite(rows['weight']).all() and (rows['weight'] >= 0).all()
    assert set(rows['tank']) <= {1} and rows['name'].nunique() == 1     # only the learner (bot index 0)
def test_play_round_without_usable_rows_returns_empty(tiny_mirror):
    with SimulatorPool(1) as pool:
        rows = play_round(tiny_mirror, tiny_mirror, pool, round_no=1, matches=1, seconds=0.5, seed=1)
    assert rows.empty
```
(`tiny_mirror` fixture: a small MLP trained like `test_model_export.trained` and exported via `export_mlp` + `load_exported` to a tmp file; put it in `conftest.py`. Learner tank id comes from the record result `result['bots'][0]['id']`; check it equals 1 in the runner and use the returned id, not a constant.)

- [ ] **Step 2: Run** `cd ml && .venv/bin/python -m pytest -q tests/test_selfplay.py tests/test_prepare.py tests/test_sim_evolve.py` → new tests fail.
- [ ] **Step 3: Implement** `Simulator.map` dispatch; `build_dataset` weighted rows (after aug/bots, before class balancing; weights taken from the `weight` column); `opponent_pool`; `play_round` (temp dir via `tempfile.TemporaryDirectory`, opponents `pool[i % 4]`, seeds `seed*100000 + round_no*1000 + i`, `load_all(tmp)`, per recording: learner rows → `clean` → `credit(learner_events)` per (match) → after all matches `round_weights` over the whole round → `weight`).
- [ ] **Step 4: Run** the same command → all pass.
- [ ] **Step 5: Commit** `feat(ml): self-play round with credit-weighted learner rows`.

### Task 3: Benchmark, gate and the improve loop

**Files:**
- Modify: `ml/tankml/selfplay.py`
- Test: `ml/tests/test_selfplay.py`

**Interfaces:**
- Consumes: Tasks 1–2; `train_mlp`, `export_mlp`, `load_exported`, `mirrored_owner_rows`, `wilson_ci` not needed.
- Produces:
  `BENCH_SEED0 = 10_000`;
  `benchmark(model: dict, mirror: dict, sim, games=BENCH, seconds=SECONDS) -> dict` with keys `vsSoldier, vsMirror, kd, shotsPerMatch, score` (seeds `BENCH_SEED0 .. +games-1`, same for every call; win = learner kills > opponent kills, draw = ½; `kd = kills / max(deaths, 1)` over all games);
  `owner_shots_per_minute(recs, owner: str) -> float` (shot events of the owner's tank / owner minutes);
  `accept(candidate: dict, current: dict, owner_spm: float, seconds=SECONDS) -> bool`;
  `improve(start_model: dict, owner_df, aug_df, sim, owner_spm: float, rounds=ROUNDS, matches=MATCHES, seconds=SECONDS, bench=BENCH, self_share=SELF_SHARE, keep_rounds=KEEP_ROUNDS, seed=0, work_dir=None, on_round=None, **credit_kw) -> tuple[dict, list[dict]]` — returns (best accepted model, history rows); history row 0 = `benchmark(start)` with `accepted: True`; `on_round(round_no, best_model, row)` after every row incl. round 0; candidate model `meta` gets `{'name': 'elite', 'round': r, 'score': ...}`.

- [ ] **Step 1: Write the failing tests**

```python
def test_benchmark_is_deterministic(tiny_mirror):
    with SimulatorPool(2) as pool:
        a = benchmark(tiny_mirror, tiny_mirror, pool, games=4, seconds=10)
        b = benchmark(tiny_mirror, tiny_mirror, pool, games=4, seconds=10)
    assert a == b and set(a) == {'vsSoldier', 'vsMirror', 'kd', 'shotsPerMatch', 'score'}
def test_accept_rules():
    cur = {'score': 0.3, 'shotsPerMatch': 10}
    assert accept({'score': 0.3, 'shotsPerMatch': 10}, cur, owner_spm=10)
    assert not accept({'score': 0.29, 'shotsPerMatch': 10}, cur, owner_spm=10)
    assert not accept({'score': 0.9, 'shotsPerMatch': 31}, cur, owner_spm=10)   # > 3x (60 s match)
    assert not accept({'score': 0.9, 'shotsPerMatch': 4.9}, cur, owner_spm=10)  # < 0.5x
    assert accept({'score': 0.9, 'shotsPerMatch': 5}, cur, owner_spm=20, seconds=30)
def test_improve_two_rounds_history_and_callback(tiny_mirror, owner_frames):
    seen = []
    with SimulatorPool(2) as pool:
        best, hist = improve(tiny_mirror, *owner_frames, pool, owner_spm=10, rounds=2, matches=4,
                             seconds=10, bench=4, on_round=lambda r, m, row: seen.append(r))
    assert [h['round'] for h in hist] == [0, 1, 2] and seen == [0, 1, 2]
    assert hist[0]['accepted'] is True
    assert set(hist[1]) == {'round', 'vsSoldier', 'vsMirror', 'kd', 'shotsPerMatch', 'accepted'}
    assert best['features'] and best['meta']['name'] in ('elite', tiny_mirror['meta'].get('name'))
def test_improve_skips_round_without_rows(tiny_mirror, owner_frames, monkeypatch):
    import tankml.selfplay as sp
    monkeypatch.setattr(sp, 'play_round', lambda *a, **k: pd.DataFrame())
    with SimulatorPool(1) as pool:
        best, hist = sp.improve(tiny_mirror, *owner_frames, pool, owner_spm=10, rounds=1, matches=1,
                                seconds=5, bench=2)
    assert hist[1]['accepted'] is False and best == tiny_mirror
```
(`owner_frames` fixture = `(owner_df, aug_df)` from the fixture recording relabelled as in `test_augment._pseudo` with ≥3 pseudo-matches; `aug_df` may be an empty frame.)

- [ ] **Step 2: Run** `cd ml && .venv/bin/python -m pytest -q tests/test_selfplay.py` → new tests fail.
- [ ] **Step 3: Implement.** Each round: `rows = play_round(current, start_model, ...)`; keep a deque of the last `keep_rounds` non-empty row frames; if no rows at all → row with the current model's last benchmark and `accepted: False`; else `build_dataset(owner_df, df_aug=aug_df, df_weighted=concat(replay), weighted_share=self_share, seed=0)` → `train_mlp` → `export_mlp` into `work_dir` (temp dir if None) → `load_exported` → `benchmark` → `accept` → if accepted, it becomes `current`/best. The Mirror opponent in self-play and benchmark is always `start_model`.
- [ ] **Step 4: Run** → all pass.
- [ ] **Step 5: Commit** `feat(ml): benchmark gate and Elite improvement loop`.

### Task 4: History, progress data and progress page

**Files:**
- Modify: `ml/tankml/evaluate.py` (`build_progress`, `tournament_entrants`)
- Modify: `client/progress.js`
- Test: `ml/tests/test_evaluate.py`

**Interfaces:**
- Produces: `progress.json` gains `eliteRounds: [{round, vsSoldier, vsMirror, kd, shotsPerMatch, accepted}]` (from history rows that have `round`); `generations` still built from rows that have `gen`; `tournament_entrants(..., early_generation=True)` uses the earliest `elite_round_N.json` with N ≥ 1 (entrant name `elite_round1` style, i.e. `stem.replace('elite_round_', 'elite_round')`), falling back to `elite_gen_*` if no round files exist.

- [ ] **Step 1: Write the failing tests**

```python
def test_progress_reads_round_history(tmp_path):
    rows = [{'round': 0, 'vsSoldier': 0.1, 'vsMirror': 0.5, 'kd': 0.2, 'shotsPerMatch': 14, 'accepted': True},
            {'round': 1, 'vsSoldier': 0.2, 'vsMirror': 0.6, 'kd': 0.3, 'shotsPerMatch': 15, 'accepted': True}]
    (tmp_path / 'elite_history.json').write_text(json.dumps(rows))
    p = build_progress([], 'Nico', models_dir=tmp_path)
    assert p['eliteRounds'] == rows and p['generations'] == []
def test_progress_still_reads_old_generation_history(tmp_path):
    (tmp_path / 'elite_history.json').write_text(json.dumps([{'gen': 1, 'best': 0.1, 'mean': 0.0, 'std': 0.1}]))
    p = build_progress([], 'Nico', models_dir=tmp_path)
    assert p['generations'] == [{'gen': 1, 'best': 0.1, 'mean': 0.0}] and p['eliteRounds'] == []
def test_tournament_entrants_uses_earliest_round(tmp_path):
    tiny = (REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text()
    for n in ('mirror', 'elite', 'elite_round_0', 'elite_round_1', 'elite_round_2'):
        (tmp_path / f'{n}.json').write_text(tiny)
    entrants, _ = tournament_entrants(tmp_path, early_generation=True)
    assert list(entrants) == ['rookie', 'soldier', 'mirror', 'elite_round1', 'elite']
```

- [ ] **Step 2: Run** `cd ml && .venv/bin/python -m pytest -q tests/test_evaluate.py` → new tests fail.
- [ ] **Step 3: Implement** the Python side; in `client/progress.js` add `roundsCard(p)`: title `Elite: Siegquote je Runde`, subtitle `Jede Runde lernt der Elite aus seinen eigenen Partien. Gemessen auf denselben 40 Testpartien je Gegner; nicht übernommene Runden sind hohl markiert.`, two series `gegen Soldat` (`#a66bff`) and `gegen Spiegel` (`#22d3ee`, dashed), x = `Runde`, y = `Siegquote`; render it instead of `fitnessCard` when `eliteRounds` is non-empty, else the old card (empty text there: `Noch kein Elite-Training gelaufen (train_elite.py).`). If `lineChart` can't mark points as hollow, show the rejected rounds as a text line under the chart (`Nicht übernommen: Runde 3, 5`).
- [ ] **Step 4: Run** the tests → pass; `npm test` → all pass; open `http://localhost:3000/progress` with a hand-written `models/progress.json` sample in a scratch copy and check the card renders (screenshot).
- [ ] **Step 5: Commit** `feat(progress): Elite win rate per round`.

### Task 5: `train_elite.py` on the new loop

**Files:**
- Modify: `ml/scripts/train_elite.py`
- Modify: `ml/tests/test_sim_evolve.py` (move the five `test_train_elite_*` tests to `ml/tests/test_train_elite.py` and adapt)
- Test: `ml/tests/test_train_elite.py`

**Interfaces:**
- Consumes: `improve`, `owner_shots_per_minute`, `load_all`, `check_same_features`, `select_owner`, `mirrored_owner_rows`, `OWNER_NAME`, `RECORDINGS_DIR`.
- Produces CLI: `--start` (default `models/mirror.json`), `--out-dir` (default `models/`), `--owner` (default `OWNER_NAME`, env `TANKML_OWNER` as elsewhere), `--data` (default `RECORDINGS_DIR`), `--rounds 10 --matches 200 --seconds 60 --bench 40 --workers 4 --seed 0 --half-life 1.0 --window 3.0 --beta 0.5 --w-max 20 --self-share 0.5 --keep-rounds 3`, `--no-mirror`. Writes `elite.json` (existing one backed up as `elite_backup_<time>.json`, as today), `elite_round_N.json` for every round incl. 0, `elite_history.json` + `elite_history.csv` (columns = history keys). Prints per round (German): `Runde 3/10: gegen Soldat 25 %, gegen Spiegel 55 %, K/D 0.31, Schüsse/Partie 15.2 – übernommen` / `– verworfen`.

- [ ] **Step 1: Write the failing tests** (use `tests/helpers.make_owner_recordings` + `generate_bot_data.py` like `test_notebook_04_does_not_overwrite_existing_elite`, tiny numbers `--rounds 1 --matches 2 --seconds 5 --bench 2 --workers 1`):
  - `test_train_elite_writes_outputs`: exit 0; `elite.json`, `elite_round_0.json`, `elite_round_1.json`, `elite_history.json` (2 rows, keys as in Global Constraints), `elite_history.csv`; nothing new under the recordings dir.
  - `test_train_elite_missing_start_model`: exit 1, stderr contains `train_mirror.py`.
  - `test_train_elite_unknown_owner`: exit 1, stderr contains `Keine Daten für Spieler` and a found name; no `elite_round_0.json` written (checked before self-play).
  - `test_train_elite_backs_up_existing_elite`: an existing `elite.json` ends up as `elite_backup_*.json` with its old content.
  - `test_train_elite_keyboard_interrupt_saves_best_accepted`: monkeypatch `improve` to call `on_round(0, start, row)` then raise `KeyboardInterrupt` → exit 130, `elite.json` equals start model; an interrupt before any `on_round` → exit 130, no `elite.json`.
- [ ] **Step 2: Run** `cd ml && .venv/bin/python -m pytest -q tests/test_train_elite.py` → fail.
- [ ] **Step 3: Implement** (keep the existing backup / Ctrl+C structure; load and validate owner data first, then `mirrored_owner_rows` unless `--no-mirror`, then `improve` inside `SimulatorPool(args.workers)`).
- [ ] **Step 4: Run** the file → pass; full `npm run ml:test` → pass.
- [ ] **Step 5: Commit** `feat(ml): train_elite.py uses self-play imitation`.

### Task 6: Notebooks and README

**Files:**
- Modify: `ml/notebooks/_build.py` (regenerate notebooks; commit only 01, 04, 05 if others only changed cell ids)
- Modify: `README.md`
- Test: `ml/tests/test_notebooks.py` (existing tests must pass; adjust the elite-overwrite test only if file names change)

**Interfaces:**
- Consumes: `improve`, `owner_shots_per_minute`, history row format, `tournament_entrants(early_generation=True)`.

- [ ] **Step 1: Notebook 01** — Elite bullet: `**Elite** startet beim Mirror und lernt aus seinen eigenen Partien: Züge vor einem Abschuss zählen mehr, Züge vor dem eigenen Tod weniger (*gewichtetes Nachahmungslernen aus Selbstspiel*).`; data-mining-goal sentence: Elite = classification with reward weights, not optimisation of weights. Phase-04 table row: `Mirror-Modell (Training) und Elite-Modell (Lernen aus Selbstspiel)`.
- [ ] **Step 2: Notebook 04** — replace the evolution section with: markdown explaining the round (the 6 steps of spec §4 in German, with the formula for `G` and `w`); markdown `### Versuch 1: Evolution der Gewichte` with the table from spec §1 and one sentence why it failed; code cell running `improve` with `QUICK` → `ROUNDS, MATCHES, SECONDS, BENCH, WORKERS = 2, 4, 10, 4, 1`, else `4, 100, 60, 20, 4`; same `OVERWRITE_ELITE` / `elite_notebook` naming as today (`{ELITE_NAME}_round_N.json`, `{ELITE_NAME}_history.json`); plot `Siegquote je Runde` (two lines, rejected rounds marked); hint that `train_elite.py` does the long run.
- [ ] **Step 3: Notebook 05** — the early-generation comparison text refers to `elite_round1` (earliest round) instead of a generation.
- [ ] **Step 4: README** — replace the Elite/evolution wording in the CRISP-DM section and script list with the new method and flags (`--rounds`, `--matches`, Ctrl+C behaviour), in German.
- [ ] **Step 5: Run** `.venv/bin/python ml/notebooks/_build.py`, then `npm run ml:test` → all pass (notebooks run in quick/demo mode).
- [ ] **Step 6: Commit** `docs(ml): notebooks and README for Elite self-play imitation`.

### Task 7: Train on the owner's data and record the result

**Files:**
- Modify (only if tuned): defaults in `ml/tankml/selfplay.py` and the notebook 04 markdown noting the tuned values and why.

- [ ] **Step 1:** `ml/.venv/bin/python ml/scripts/train_elite.py --workers 8 --out-dir <scratch>` (defaults otherwise) and read the per-round lines.
- [ ] **Step 2:** If no round is accepted or the score is flat, try at most one tuning pass (e.g. `--beta 1.0` or `--self-share 0.3`) into another scratch dir; pick the better run; record both runs' round tables in notebook 04 markdown.
- [ ] **Step 3:** Copy the chosen run to `models/` by running `train_elite.py` with the chosen flags (backs up the old `elite.json`), then `ml/.venv/bin/python ml/scripts/evaluate.py --owner Nico`.
- [ ] **Step 4:** Success check from spec §6: Elite's win rate vs Soldier above Mirror's with non-overlapping Wilson intervals (from the tournament table); report the 60 % targets met or not.
- [ ] **Step 5: Commit** any tuned defaults/notebook text: `chore(ml): tuned Elite self-play defaults on owner data`.
