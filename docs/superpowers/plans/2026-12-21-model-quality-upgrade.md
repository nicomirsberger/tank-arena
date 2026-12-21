# Model Quality Upgrade (Modellqualität, Explainability, Repo-Hygiene) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Das Projekt so ausbauen, dass Modelltraining und Modellqualität einer kritischen Prüfung (F1, Kreuzvalidierung, Ablation, ELO, Generalisierung, Echtzeitfähigkeit) standhalten, dazu Replay-, Zuschauer- und Erklär-Funktionen, reproduzierbare Umgebung, CI und eine englische README.

**Architecture:** Fünf unabhängige Spuren (A–E) mit getrennten Dateien laufen parallel in eigenen Git-Worktrees und werden je von einem Reviewer geprüft. Danach führt Spur F (ein Agent, nacheinander) alles in Notebooks, Fortschrittsseite und Doku zusammen und trainiert die Modelle neu. Zum Schluss prüft ein Reviewer den ganzen Branch.

**Tech Stack:** Python 3.12 (numpy, pandas, scikit-learn, matplotlib, pytest, Jupyter), Node ≥ 18 (`node:test`, `ws`), Vanilla-JS-Client, GitHub Actions.

**Spec:** Ideenliste des Nutzers vom 2026-12-21 (drei Blöcke) plus der vorherige Vorschlag zu ehrlichen Kennzahlen; alle Festlegungen stehen unten unter „Entscheidungen“.

## Entscheidungen (aus den Ideen, mit Begründung)

1. **Kennzahlen** (vorheriger Vorschlag, passt zu „F1 und Qualitätskriterien“): Macro-/Weighted-F1, Precision/Recall je Aktion, Balanced Accuracy, Log-Loss, Top-3, F1 je Teilaufgabe Drehen/Fahren/Feuern. Heute: Genauigkeit 0,64, Macro-F1 0,27, **F1 Feuern = 0**.
2. **Kreuzvalidierung nach Partie** statt einer Zufallsaufteilung (eine Partie hat 4270 von 11 274 Zeilen).
3. **ELO** über einen Pool aus Rookie, Soldat, Adaptiv, Spiegel, Elite und allen `elite_round_*.json`; berechnet per Bradley-Terry auf der Elo-Skala, Soldat = 1000. Die alten `elite_gen_*.json` (verworfene Evolutionsmethode) gehören **nicht** in den Pool. Das Übernahme-Gate im Selbstspiel bleibt unverändert; ELO ist die Fortschrittskurve.
4. **Ablation:** CV-Macro-F1 für (a) ohne Augmentation, (b) mit Spiegel-Augmentation, (c) + Soldat-Daten Gewicht 0,1, (d) + Soldat-Daten Gewicht 0,3, (e) mit Klassengewichten. Plus Turnier mlp vs. rules vs. adaptive (über ELO-Turnier abgedeckt).
5. **Generalisierung:** Jede Partie hat schon eine Zufallskarte; neu sind Kartenstile `open` (keine inneren Wände) und `dense` (doppelt so viele Hindernisse) sowie zwei unbekannte Gegner `camper` (steht, dreht zum Gegner, schießt bei Sichtlinie) und `random` (gleichverteilte Zufallsaktion). Beide gibt es nur im Headless-Runner, nicht in der Lobby.
6. **Explainability:** `brain.js` zeigt heute Tasten, Sicherheit und Label, keine Neuronen. Neu: Top-3-Einflussgruppen per Gradient × Eingabe. Die Gruppe „Mine in der Nähe“ gibt es nicht, weil Minen kein Merkmal sind.
7. **Hyperparameter** zentral in `config.py`, als `meta.hyperparams` im Modell-JSON. „Generationen“ entfällt (nur in der alten Evolution); stattdessen die Selbstspiel-Parameter.
8. **Abhängigkeiten:** `requirements.txt` pinnt die 8 direkten Pakete exakt; `requirements-lock.txt` = vollständiges `pip freeze`. Ein reines `pip freeze` in `requirements.txt` würde über 100 transitive Pakete mit macOS-spezifischen Versionen festschreiben.
9. **IDE-Dateien:** `.idea/` raus aus Git; `.run/` bleibt (Startkonfigurationen sind nützlich und enthalten nichts Persönliches).
10. **Windows:** `Tank Arena starten.bat` (setzt installiertes Node voraus, kein Auto-Download), plattformneutrales `npm run ml:setup`.
11. **Mehr Daten:** Soldat-Daten nur behalten, wenn die Ablation einen höheren CV-Macro-F1 **auf Menschen-Partien** zeigt. Die Lernkurve sagt, ob weitere eigene Partien lohnen.
12. **Branch:** Alles auf `feature/model-quality`; Merge nach `main` erst nach der Freigabe durch den Nutzer.

## Global Constraints

- Nutzertexte, Notebooks und Konsolenmeldungen auf **Deutsch**; Code-Bezeichner Englisch. Ausnahme: `README_eng.md`.
- Keine neuen Abhängigkeiten (kein PyTorch, keine JS-Pakete außer `ws`).
- Nie nach `data/recordings` schreiben; Showcase-Replays nach `data/replays/`, Soldat-Übungsdaten nach `data/bot_recordings/`.
- `FEATURES_VERSION` bleibt 2; Modellformat `tank-mlp` Version 1 bleibt ladbar (`meta` ist frei).
- Bestehende Tests bleiben grün: `npm test` und `npm run ml:test`.
- Metriken immer mit `labels=range(18)` und `zero_division=0`.
- Jede Spur committet nur ihre eigenen Dateien (Liste je Task); gemeinsame Dateien (`ml/notebooks/_build.py`, `client/progress.js`, `README.md`, `package.json`) fasst nur Spur F an, außer wo ein Task es ausdrücklich nennt.

## Review Focus

1. **Frischer Klon / CI ohne `elite_round_*.json`, ohne `data/recordings`:** ELO-Pool, Replay-Liste und Notebooks laufen ohne Absturz (leere Liste, Hinweis). → Tests in Task B1, D1.
2. **Replay-Endpunkt mit `../` oder fremder Endung:** 400, nie eine Datei außerhalb der Replay-Ordner. → Test in Task D1.
3. **Zuschauer verlässt die Partie, nur noch Bots übrig:** Partie endet, Lobby leert die Bots wie heute. → Test in Task D2.
4. **Winzige Partien in der CV** (zwei Tester-Partien mit 5 Zeilen) und Aktionen, die in einem Fold fehlen: keine NaN-Kennzahlen, kleine Partien nur im Training. → Test in Task A2.
5. **Brain-Overlay bei Regel-Bots und bei Adaptiv nach Stufenwechsel:** keine Balken ohne Modell, kein Absturz. → Test in Task C1.

---

## Ausführung (Parallelisierung)

| Welle | Spuren | Wie |
|---|---|---|
| 1 | A, B, C, D, E | je ein Implementer-Subagent, `isolation: "worktree"`, Branch `track/<a…e>`; nach jedem Task ein Reviewer-Subagent (Spec-Treue, dann Codequalität) |
| Merge | – | Controller merged `track/*` nacheinander in `feature/model-quality`, danach `npm test` und `npm run ml:test` |
| 2 | F | ein Implementer, nacheinander F1–F4; Training (F3) läuft im Hintergrund |
| Abschluss | – | ein Reviewer prüft den ganzen Branch (`superpowers:requesting-code-review`), danach Freigabe durch den Nutzer |

Dateibesitz in Welle 1 (keine Überschneidung):

| Spur | Dateien |
|---|---|
| A | `ml/tankml/config.py`, `metrics.py` (neu), `cv.py` (neu), `model.py`, `prepare.py`, `export.py`, `selfplay.py` (nur Konstanten-Import), `ml/scripts/train_mirror.py`, `ml/scripts/ablation.py` (neu), `ml/tests/test_metrics.py`, `test_cv.py` (neu) |
| B | `ml/tankml/elo.py` (neu), `ml/tankml/evaluate.py`, `ml/scripts/evaluate.py`, `server/map.js`, `server/headless/runner.js`, `server/bots/policies/scripted.js` (neu), `ml/tests/test_elo.py` (neu), `ml/tests/test_evaluate.py`, `test/unit/generalization.test.js` (neu) |
| C | `server/bots/explain.js` (neu), `server/bots/policies/mlp.js`, `server/bots/BotController.js`, `server/game/net.js`, `client/brain.js`, `server/bench/inference.js` (neu), `test/unit/explain.test.js` (neu) |
| D | `server/index.js`, `server/room.js`, `server/game/Game.js`, `server/game/modes/*.js`, `client/lobby.js`, `client/index.html`, `client/style.css`, `client/game.js`, `client/hud.js`, `client/replay.html` + `replay.js` (neu), `ml/scripts/record_showcase.py` (neu), `test/unit/replay.test.js`, `spectator.test.js` (neu) |
| E | `ml/requirements.txt`, `ml/requirements-lock.txt` (neu), `.gitignore`, `.idea/` (entfernen), `Tank Arena starten.bat` (neu), `scripts/setup-ml.js` (neu), `.github/workflows/ci.yml` (neu), `test/unit/headless.test.js` (nur Zeitgrenze) |

---

## Spur A: Kennzahlen, Kreuzvalidierung, Hyperparameter, Ablation

### Task A1: Hyperparameter zentralisieren und ins Modell schreiben

**Files:**
- Modify: `ml/tankml/config.py`, `ml/tankml/model.py`, `ml/tankml/export.py`, `ml/tankml/selfplay.py`
- Test: `ml/tests/test_model_export.py`

**Interfaces:**
- Produces: `config.MLP_PARAMS = {'hidden': (64, 64), 'alpha': 3.0, 'learning_rate_init': 0.001, 'max_iter': 200, 'class_weight_power': 0.0}`, `config.SEED = 0`, `config.SELFPLAY_PARAMS` (dict mit den heutigen Werten aus `selfplay.py`: `half_life, window, beta, w_max, self_share, keep_rounds, rounds, matches, seconds, bench, move_min_share`). `train_mlp(ds, params=None, seed=SEED) -> MLPClassifier` (params überschreibt `MLP_PARAMS` schlüsselweise; alte Keyword-Argumente `hidden`, `max_iter`, `alpha` bleiben als Overrides). `export_mlp(..., hyperparams=None)` schreibt `meta['hyperparams']`.

- [ ] **Step 1: Failing test** `test_export_writes_hyperparams`: Modell mit `train_mlp(ds, params={'hidden': (8,)})` exportieren; `json['meta']['hyperparams']['hidden'] == [8]` und `['alpha'] == 3.0`.
- [ ] **Step 2:** `cd ml && .venv/bin/python -m pytest tests/test_model_export.py -q` → FAIL.
- [ ] **Step 3:** Implementieren. `selfplay.py` liest seine Modulkonstanten aus `SELFPLAY_PARAMS` (Namen bleiben, damit `train_elite.py` und Tests unverändert laufen). `class_weight_power` p: Zeilengewicht × `(n / (k·n_c))^p` (nutzt `prepare.class_weights`).
- [ ] **Step 4:** Ganze Python-Suite → PASS.
- [ ] **Step 5:** Commit `feat(ml): central hyperparameters, written into model meta`.

### Task A2: Kennzahlen-Modul und Kreuzvalidierung nach Partie

**Files:**
- Create: `ml/tankml/metrics.py`, `ml/tankml/cv.py`
- Test: `ml/tests/test_metrics.py`, `ml/tests/test_cv.py`

**Interfaces:**
- Produces:
  - `classification_metrics(y_true, proba, classes) -> dict` mit Schlüsseln `accuracy, balanced_accuracy, macro_f1, weighted_f1, log_loss, top3, per_class` (DataFrame: `action, label, precision, recall, f1, support`, 18 Zeilen), `sub` (`{'turn'|'move'|'fire': {'accuracy', 'macro_f1', 'f1': list}}`), `confusion` (18×18 ndarray). `proba` hat Spalten in der Reihenfolge `classes`; fehlende Klassen gelten als Wahrscheinlichkeit 0 (Log-Loss mit `eps=1e-15` geclippt).
  - `cross_validate(df_owner, df_aug=None, df_bots=None, bot_weight=0.3, params=None, k=5, min_rows=50, seed=SEED) -> pd.DataFrame` (eine Zeile je Fold: `fold, test_matches, n_test` und alle Skalare aus `classification_metrics`). Partien mit < `min_rows` Zeilen nach `clean` sind nie Testpartie. Folds per `GroupKFold` über die übrigen Partien; Augmentation und Bot-Daten nur für Trainingspartien. Weniger als `k` Testpartien → `k = Anzahl`.
  - `summarize(cv_df) -> dict[str, tuple[float, float]]` (Mittelwert, Standardabweichung).
  - `grid_search(df_owner, df_aug, grid: dict[str, list], **cv_kw) -> pd.DataFrame` (eine Zeile je Kombination, Spalten `params` + `macro_f1_mean, macro_f1_std, accuracy_mean`, absteigend nach `macro_f1_mean`).
  - `learning_curve(df_owner, df_aug=None, fractions=(0.25, 0.5, 0.75, 1.0), repeats=3, **cv_kw) -> pd.DataFrame` (Spalten `fraction, n_matches, n_rows, macro_f1_mean, macro_f1_std, accuracy_mean`); Teilmengen der **Trainings**partien je Fold, Testfolds bleiben gleich.

- [ ] **Step 1: Failing tests** (`test_metrics.py`):
  - `test_perfect_prediction`: `macro_f1 == 1`, `log_loss < 1e-6`.
  - `test_fire_f1_zero_when_never_predicted`: y mit Feuer-Aktionen, proba nie Feuer-argmax → `sub['fire']['f1'][1] == 0` und kein NaN in allen Skalaren.
  - `test_missing_classes_in_proba`: `classes=[0, 2]`, y enthält 5 → `log_loss` endlich, `per_class` hat 18 Zeilen.
- [ ] **Step 2: Failing tests** (`test_cv.py`, Fixture aus `helpers.make_owner_recordings` mit ≥ 6 Partien plus einer Partie mit 5 Zeilen):
  - `test_small_matches_never_test`: die 5-Zeilen-Partie kommt in keiner `test_matches`-Liste vor.
  - `test_folds_disjoint_and_cover`: Vereinigung der Testpartien = alle Partien mit ≥ `min_rows`, paarweise disjunkt.
  - `test_summary_has_mean_std`: `summarize(df)['macro_f1']` ist ein Tupel endlicher Zahlen.
  - `test_learning_curve_monotone_rows`: `n_rows` steigt mit `fraction`.
- [ ] **Step 3:** Tests laufen lassen → FAIL.
- [ ] **Step 4:** Implementieren (Daten-Pipeline wie `build_dataset`: `clean`, Scaler nur aus Trainingsdaten).
- [ ] **Step 5:** Tests → PASS; ganze Suite → PASS.
- [ ] **Step 6:** Commit `feat(ml): classification metrics and match-grouped cross-validation`.

### Task A3: train_mirror mit `--cv`, `--tune` und Kennzahlen-Datei; Ablations-Skript

**Files:**
- Modify: `ml/scripts/train_mirror.py`
- Create: `ml/scripts/ablation.py`
- Test: `ml/tests/test_train_mirror.py` (neu), `ml/tests/test_ablation.py` (neu)

**Interfaces:**
- Consumes: A1, A2.
- Produces: `models/mirror_metrics.json` = `{'test': <Skalare + per_class als Liste von Dicts + sub>, 'cv': {metric: [mean, std]}, 'baseline': float, 'params': dict}`; `models/mirror_tuning.csv` (aus `grid_search`); `models/ablation.csv` (Spalten `variant, macro_f1_mean, macro_f1_std, accuracy_mean, balanced_accuracy_mean, fire_f1_mean`).
- Grid für `--tune`: `alpha ∈ {0.3, 1, 3, 10}`, `hidden ∈ {(32,), (64, 64), (128, 64)}`, `class_weight_power ∈ {0, 0.5, 1}`. Bestes Ergebnis nach CV-Macro-F1 wird trainiert und exportiert.
- Ablations-Varianten genau wie Entscheidung 4; Soldat-Daten aus `--bot-data <Ordner>` (Standard `data/bot_recordings`, wird bei Bedarf mit `generate_bot_data.py --matches 40 --out data/bot_recordings` erzeugt).

- [ ] **Step 1: Failing tests:** `test_train_mirror_writes_metrics` (kleine Fixture, `--cv --out <tmp>/mirror.json`) → `mirror_metrics.json` hat `test.macro_f1`, `cv.macro_f1` mit 2 Werten, `test.sub.fire`; `test_ablation_variants` (mit `--variants none,mirror --k 2`) → CSV mit genau diesen zwei Zeilen.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementieren. Konsolenausgabe druckt eine Tabelle: Genauigkeit, Balanced Accuracy, Macro-F1, F1 Drehen/Fahren/Feuern, je Test und CV (Mittel ± Std).
- [ ] **Step 4:** → PASS; ganze Suite → PASS.
- [ ] **Step 5:** Commit `feat(ml): mirror metrics file, tuning and ablation study`.

---

## Spur B: ELO, Turnier mit Adaptiv, Generalisierung

### Task B1: ELO aus Turnierergebnissen, Checkpoint-Pool

**Files:**
- Create: `ml/tankml/elo.py`
- Modify: `ml/tankml/evaluate.py`, `ml/scripts/evaluate.py`
- Test: `ml/tests/test_elo.py`, `ml/tests/test_evaluate.py`

**Interfaces:**
- Produces:
  - `elo_from_tournament(df, anchor='soldier', anchor_rating=1000.0, prior_games=1.0) -> pd.Series` (Index = Teilnehmer). Eingabe = DataFrame aus `tournament()`. Bradley-Terry per MM-Iteration; Unentschieden = halber Sieg; `prior_games` = virtuelle Unentschieden gegen den Anker gegen unendliche Werte; Elo = `400·log10(strength)`, verschoben auf `anchor_rating`.
  - `elo_bootstrap(df, n=200, seed=0) -> pd.DataFrame` (`entrant, elo, ci_lo, ci_hi`, 95 %).
  - `checkpoint_pool(models_dir) -> tuple[dict, list[str]]`: `rookie, soldier, adaptive` (Policy `level`), `mirror`, `elite`, `elite_round_<n>` für jede vorhandene Datei (sortiert nach n); Hinweise für fehlende Dateien. Nie `elite_gen_*`.
  - `elo_progress(ratings: pd.Series) -> list[dict]` = `[{'round': n, 'elo': x}]` aus den `elite_round_<n>`-Einträgen.
  - `build_progress(...)` bekommt `elo=None` und schreibt `progress['elo'] = {'ratings': [{entrant, elo, ci_lo, ci_hi}], 'rounds': [...]}` wenn gegeben.
- [ ] **Step 1: Failing tests:**
  - `test_elo_ordering`: A schlägt B 9:1, B schlägt C 9:1 → `elo[A] > elo[B] > elo[C]`, `elo['B'] == 1000` mit `anchor='B'`.
  - `test_elo_finite_with_perfect_record`: A gewinnt alles → endlich.
  - `test_checkpoint_pool_without_rounds(tmp_path)`: nur `mirror.json` vorhanden → Pool hat `rookie, soldier, adaptive, mirror`, Hinweis zu `elite.json`, kein Absturz.
  - `test_checkpoint_pool_ignores_gen_files`.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementieren; `scripts/evaluate.py` nutzt `checkpoint_pool` (`--rounds-max N` begrenzt auf die N neuesten Runden, Standard alle) und schreibt `models/elo.csv`.
- [ ] **Step 4:** → PASS; Suite → PASS.
- [ ] **Step 5:** Commit `feat(ml): Elo ratings over checkpoint pool incl. adaptive`.

### Task B2: Kartenstile und unbekannte Gegner für Generalisierung

**Files:**
- Modify: `server/map.js`, `server/headless/runner.js`, `ml/tankml/evaluate.py`
- Create: `server/bots/policies/scripted.js`, `test/unit/generalization.test.js`
- Test: `ml/tests/test_evaluate.py`

**Interfaces:**
- Produces:
  - `generateMap(rng, { style = 'standard' } = {})`, `style ∈ {'standard', 'open', 'dense'}`; `open` = keine inneren Hindernisse, `dense` = doppelte Hindernisanzahl; Symmetrie und Erreichbarkeit wie heute.
  - Runner: Feld `mapStyle` im `match`/`record`-Befehl (unbekannter Wert → `ok:false`); Bot-Policy `{"policy": "scripted", "name": "camper" | "random"}`.
  - `createScriptedPolicy(name) -> { name, decide(view, features, rng) }`.
  - Python: `generalization(sim, entrants, seeds, seconds=60) -> pd.DataFrame` mit Spalten `scenario, entrant, opponent, win_rate, kd`; Szenarien `standard` (Seeds ab 20 000, nie in Training/Bench), `open`, `dense` je gegen Soldat, `vs_camper`, `vs_random` auf Standardkarten.
- [ ] **Step 1: Failing tests (JS):** `open` hat 0 innere Wände; `dense` hat mehr Wandfläche als `standard` (gleicher Seed); alle Stile bestehen `isFullyConnected`; Runner mit `mapStyle: 'foo'` → `ok:false`; Partie Soldat vs. `camper` läuft und der Camper legt < 50 px zurück (`distance`).
- [ ] **Step 2: Failing test (Python):** `test_generalization_table` (2 Seeds, 10 s) → alle 5 Szenarien vorhanden, `0 ≤ win_rate ≤ 1`.
- [ ] **Step 3:** → FAIL. **Step 4:** Implementieren. **Step 5:** → PASS, `npm test` und Python-Suite grün.
- [ ] **Step 6:** Commit `feat: map styles and scripted opponents for generalization tests`.

---

## Spur C: Explainability und Inferenzzeit

### Task C1: Top-3-Einflussfaktoren im Bot-Gehirn

**Files:**
- Create: `server/bots/explain.js`, `test/unit/explain.test.js`
- Modify: `server/bots/policies/mlp.js`, `server/bots/BotController.js`, `server/game/net.js`, `client/brain.js`

**Interfaces:**
- Produces:
  - `FEATURE_GROUP_LABELS` in `explain.js`, Zuordnung Merkmal → Gruppe (erste passende Regel):
    `enemy*_los` „Gegner in Schusslinie“; `enemy*_aiming` „Gegner zielt auf mich“; übrige `enemy*` „Gegnerposition“; `ray*` „Wandabstand“; `bullet*` „Kugel in der Nähe“; `powerup*` „Power-up“; `prev_*` „Vorige Tasten“; `self_cooldown_ready`, `self_bullets_ratio` „Waffe bereit“; übrige `self_*` „Eigener Zustand“.
  - `explainDecision(model, x, action, k = 3) -> Array<[label: string, share: number]>`: Gradient der Log-Wahrscheinlichkeit der gewählten Aktion nach der (normierten) Eingabe, × Eingabe, Beträge je Gruppe summiert, Top-k, Anteile auf Summe 1 normiert, auf 2 Stellen gerundet.
  - `createMlpPolicy(...).decide(view, features, rng, { explain = false } = {})` liefert zusätzlich `explain` wenn gewünscht. `BotController` fordert es nur an, wenn `game.brainEnabled`.
  - Brain-Nachricht: Eintrag wird `[botId, action, conf, label, explain]` (`explain` = `[]` ohne Modell). `brain.js` zeichnet unter den Tasten 3 Balken (Breite ∝ Anteil, Text = Gruppe).
- [ ] **Step 1: Failing tests:** Handgebautes Modell, in dem nur `ray0_dist` einen Gewichtspfad zur Ausgabe hat → Top-1 „Wandabstand“ mit Anteil 1; Anteile summieren zu 1 ± 0,01; Regel-Policy-Bot im Brain-Payload hat `[]`; Adaptiv-Bot nach Wechsel auf `mirror` (Fixture `mlp_tiny.json`) liefert ≥ 1 Eintrag; jede Merkmalsbezeichnung aus `FEATURE_NAMES` hat eine Gruppe.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementieren. **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(bots): top-3 decision factors in brain overlay`.

### Task C2: Inferenzzeit messen

**Files:**
- Create: `server/bench/inference.js`
- Test: `test/unit/explain.test.js` (ein Smoke-Test)

**Interfaces:**
- Produces: `node server/bench/inference.js [--decisions 3000] [--json]` → JSON `{decisions, budgetMs: 100, tickMs: 16.67, policies: {rules|mirror|elite|adaptive: {meanUs, p50Us, p99Us, maxUs}}, featuresMeanUs}`. Zeiten je `decide`-Aufruf inkl. `buildView` + `extractFeatures`, gemessen mit `process.hrtime.bigint()` an Zuständen aus einer Headless-Partie (4 Soldaten, Seed 1); 200 Aufwärmaufrufe verworfen. Fehlt ein Modell, fehlt dessen Eintrag.
- [ ] **Step 1: Failing smoke test:** `--decisions 50 --json` liefert parsebares JSON mit `policies.rules.meanUs > 0`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementieren. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(bench): per-decision inference timing for all policies`.

---

## Spur D: Replay-Player und Zuschauermodus

### Task D1: Replay-Player

**Files:**
- Modify: `server/index.js`, `client/lobby.js`, `client/index.html`
- Create: `client/replay.html`, `client/replay.js`, `ml/scripts/record_showcase.py`, `test/unit/replay.test.js`

**Interfaces:**
- Produces:
  - `GET /api/recordings` → `[{file, source: 'recordings'|'replays', mode, startedAt, players: [names], durationS}]`, neueste zuerst; fehlende Ordner = leere Liste.
  - `GET /api/recordings/<source>/<file>` → Datei als `application/x-ndjson`; `file` muss `^[\w.-]+\.jsonl$` entsprechen, `source` eine der zwei Quellen, sonst 400; nicht vorhanden 404.
  - `/replay` → `replay.html`. Steuerung: Datei-Auswahl, Play/Pause, Tempo 0,5×/1×/2×/4×, Zeitleiste zum Springen; zeichnet Karte (aus Header), Panzer, Kugeln, Power-ups, Minen aus den `snap`-Zeilen mit Interpolation zwischen Snapshots und vorhandenen Render-Funktionen aus `render.js`.
  - Lobby-Link „Replays ansehen“ neben „Fortschritt der Bots“.
  - `record_showcase.py --a <modell|level> --b <modell|level> --seed 1 --seconds 60` → schreibt per Runner `record` nach `data/replays/<a>_vs_<b>_<seed>.jsonl`.
- [ ] **Step 1: Failing tests:** Server mit temporären Ordnern (`recordDir`, `replayDir` per Option): Liste enthält eine Fixture-Datei mit Namen/Modus; `../package.json`, `%2e%2e%2fpackage.json`, `x.txt` → 400; unbekannte Datei → 404; leere Ordner → `[]`.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementieren. **Step 4:** `npm test` → PASS. Manuell: `npm start`, `/replay` zeigt eine Aufnahme flüssig.
- [ ] **Step 5:** Commit `feat: replay player for recorded matches`.

### Task D2: Zuschauermodus (Bot gegen Bot)

**Files:**
- Modify: `server/room.js`, `server/game/Game.js`, `server/game/modes/ffa.js`, `teams.js`, `client/lobby.js`, `client/game.js`, `client/hud.js`, `client/style.css`
- Create: `test/unit/spectator.test.js`

**Interfaces:**
- Produces: Lobby-Schalter „Nur zuschauen“ je Mensch (`{t: 'spectate', on: bool}`); `player.spectator`. Zuschauer bekommen keinen Panzer, zählen nicht zu `minPlayers`, halten aber die Partie am Leben (zählen als Mensch für „Partie endet ohne Menschen“). Start erlaubt bei ≥ 2 Panzern (Bots genügen), wenn mindestens ein Mensch zuschaut oder spielt. Im Modus Überleben ist der Schalter gesperrt. Client: Zuschauer sieht die ganze Arena, HUD „Zuschauer“, Rangliste, Bot-Gehirn mit B nutzbar; keine Tasteneingabe wird gesendet.
- [ ] **Step 1: Failing tests:** Lobby mit 1 Zuschauer + 2 Bots → Start erlaubt, Spiel hat genau 2 Panzer; Zuschauer trennt sich → Partie endet, Bots werden entfernt, Phase `lobby`; Überleben + Zuschauer → Start abgelehnt; Eingaben eines Zuschauers werden ignoriert.
- [ ] **Step 2:** → FAIL. **Step 3:** Implementieren. **Step 4:** `npm test` → PASS (inkl. Integrationstest `test/test.js`).
- [ ] **Step 5:** Commit `feat: spectator mode for bot-vs-bot matches`.

---

## Spur E: Reproduzierbarkeit und Repo-Hygiene

### Task E1: Abhängigkeiten pinnen, IDE-Dateien, Windows-Start, ML-Setup

**Files:**
- Modify: `ml/requirements.txt`, `.gitignore`
- Create: `ml/requirements-lock.txt`, `Tank Arena starten.bat`, `scripts/setup-ml.js`
- Delete from Git: `.idea/` (`git rm -r --cached .idea`, lokal bleibt der Ordner)

**Interfaces:**
- Produces: `requirements.txt` exakt: `numpy==2.4.6`, `pandas==3.1.2`, `matplotlib==3.11.2`, `scikit-learn==1.9.1`, `jupyter==1.1.1`, `nbformat==5.11.1`, `pytest==9.2.0`, `ipykernel==7.4.0`, Kopfkommentar „getestet mit Python 3.12“. `requirements-lock.txt` = `ml/.venv/bin/pip freeze`. `.gitignore`: `.idea/` statt `.idea/workspace.xml`. `scripts/setup-ml.js`: erzeugt `ml/.venv` mit `python3` bzw. unter Windows `py -3`, installiert `requirements.txt`, Pfade per `process.platform`. `.bat`: prüft `where node` (sonst deutsche Meldung mit Link nodejs.org und Pause), `npm install` wenn `node_modules` fehlt, startet `npm start`, öffnet `http://localhost:3000`.
- [ ] **Step 1:** Frisches venv im Scratchpad aus `requirements.txt` erzeugen, `pytest -q` darin → PASS (beweist die Pins).
- [ ] **Step 2:** `node scripts/setup-ml.js --dry-run` druckt die Befehle für die aktuelle Plattform.
- [ ] **Step 3:** `git status` zeigt `.idea/` gelöscht und nicht mehr untracked.
- [ ] **Step 4:** Commit `chore: pin Python deps, drop .idea, Windows start and ml setup`.

### Task E2: CI-Pipeline

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `test/unit/headless.test.js` (Zeitgrenze)

**Interfaces:**
- Produces: Workflow „CI“ bei `push` und `pull_request`: Job `node` (ubuntu-latest, Node 22, `npm ci`, `npm test`); Job `python` (Node 22 + Python 3.12, `npm ci`, `pip install -r ml/requirements.txt`, `cd ml && python -m pytest -q`). Pip-Cache an. Leistungstest „60 s Partie in < 1,2 s“: Grenze × 3, wenn `process.env.CI` gesetzt ist.
- [ ] **Step 1:** `CI=1 npm test` lokal → PASS.
- [ ] **Step 2:** Workflow-YAML prüfen mit `python -c "import yaml,sys; yaml.safe_load(open('.github/workflows/ci.yml'))"` (oder `node -e` mit JSON-Ausgabe, falls kein PyYAML) → kein Fehler.
- [ ] **Step 3:** Commit `ci: run JS and Python tests on push`.

---

## Spur F (Welle 2): Zusammenführen, Neu-Trainieren, Doku

### Task F1: Notebooks

**Files:** Modify `ml/notebooks/_build.py` (erzeugt die `.ipynb`), `ml/tests/test_notebooks.py` falls nötig.

- 04: Kennzahlen-Tabelle (Test + CV Mittel ± Std), Precision/Recall/F1 je Aktion (Balken), F1 Drehen/Fahren/Feuern, Konfusionsmatrix normiert, Hyperparameter-Suche (Tabelle Top 5), **Ablation** (Tabelle + Balken mit Fehlerbalken), **Lernkurve** (Macro-F1 gegen Partien, mit Streuband) mit Text, ob mehr Daten lohnen. Selbstspiel-Teil zeigt `meta.hyperparams`.
- 05: **ELO**-Tabelle mit Konfidenzintervall, ELO-Kurve je Trainingsrunde, Turnier inkl. Adaptiv, **Generalisierung** (Tabelle Szenario × Siegquote, Vergleich zu `standard`, Text zur Überanpassung), Abgleich mit Kriterien (Spiegel-Kriterium zusätzlich über Macro-F1 berichtet).
- 06: Inferenzzeit-Tabelle aus `server/bench/inference.js --json` gegen das Budget (100 ms je Entscheidung, 16,7 ms Tick), Exportformat inkl. `hyperparams`.
- [ ] Demo-Modus und echte Daten: `npm run ml:test` grün (Notebook-Tests führen die Notebooks aus).
- [ ] Commit `docs(ml): notebooks show F1, CV, ablation, learning curve, Elo, generalization, latency`.

### Task F2: Fortschrittsseite und npm-Skripte

**Files:** Modify `ml/tankml/evaluate.py` (`build_progress` liest `mirror_metrics.json`), `client/progress.js`, `client/progress.html`, `package.json`.

- KPIs: Macro-F1 (CV Mittel ± Std), F1 Feuern, Genauigkeit; neues Diagramm ELO je Runde; Tabelle ELO aller Teilnehmer.
- `package.json`: `"bench": "node server/bench/inference.js"`, `"ml:setup": "node scripts/setup-ml.js"`.
- [ ] Test in `test_evaluate.py`: `build_progress` mit `mirror_metrics.json` → `progress['mirror']['macroF1']` gesetzt; ohne Datei → `None`, kein Absturz.
- [ ] Commit `feat(progress): F1 and Elo on progress page`.

### Task F3: Neu trainieren (Controller, Hintergrund)

- [ ] `python ml/scripts/generate_bot_data.py --matches 40 --out data/bot_recordings`
- [ ] `python ml/scripts/ablation.py` → `models/ablation.csv`; Entscheidung über Soldat-Daten nach Entscheidung 11.
- [ ] `python ml/scripts/train_mirror.py --tune --cv` (plus `--with-bots`, falls die Ablation es stützt)
- [ ] `python ml/scripts/train_elite.py` (ca. 25 Min.), `python ml/scripts/evaluate.py`
- [ ] Ergebnis-Zahlen für F4 notieren; Commit `chore(models): retrain with tuned hyperparameters`.

### Task F4: README (Deutsch) und README_eng.md

- [ ] `README.md`: Abschnitte 4 und 5 um Kennzahlen, CV, Hyperparameter-Suche, Ablation, Lernkurve, ELO, Generalisierung, Inferenzzeit ergänzen (mit den echten Zahlen aus F3); neue Funktionen (Replays, Zuschauen, Einflussfaktoren), `npm run ml:setup`, `bench`, Windows-Start, CI-Badge.
- [ ] `README_eng.md`: vollständige englische Fassung mit gleicher Struktur; oben je ein Link zwischen beiden Sprachen.
- [ ] Commit `docs: README update and English README_eng.md`.

---

## Abschluss

- [ ] Ganzer Branch: `npm test`, `CI=1 npm test`, `npm run ml:test` grün.
- [ ] Reviewer-Subagent über `main..feature/model-quality` mit Fokus auf „Review Focus“.
- [ ] Ergebnis an den Nutzer; Merge nach `main` und Push erst nach seiner Freigabe (der Push von `.github/workflows/` braucht ein GitHub-Token mit `workflow`-Recht).
