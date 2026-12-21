const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { FEATURE_NAMES } = require('../../server/bots/features');
const { ACTION_COUNT } = require('../../server/bots/actions');
const { loadModel, createMlpPolicy } = require('../../server/bots/policies/mlp');
const { createAdaptivePolicy } = require('../../server/bots/policies/adaptive');
const { createPolicy } = require('../../server/bots/levels');
const { BotController } = require('../../server/bots/BotController');
const { Game } = require('../../server/game');
const { stateFor } = require('../../server/game/net');
const { mulberry32 } = require('../../server/util/rng');
const { explainDecision, groupOf, FEATURE_GROUP_LABELS } = require('../../server/bots/explain');

const tiny = loadModel(path.join(__dirname, '../fixtures/mlp_tiny.json'));

/** Modell mit einer einzigen Softmax-Schicht; nur ray0_dist hat einen Gewichtspfad zu Aktion 0. */
function handModel() {
  const W = Array.from({ length: ACTION_COUNT }, () => [0, 0]);
  W[0][0] = 2;
  return {
    format: 'tank-mlp', version: 1, featuresVersion: 2,
    features: ['ray0_dist', 'self_x'], mean: [0, 0], std: [1, 1],
    layers: [{ W, b: new Array(ACTION_COUNT).fill(0), activation: 'softmax' }],
  };
}

test('explainDecision: nur ray0_dist wirkt -> Top-1 Wandabstand mit Anteil 1', () => {
  const out = explainDecision(handModel(), [0.7, 0.9], 0);
  assert.deepStrictEqual(out[0], ['Wandabstand', 1]);
  assert.ok(out.length >= 1 && out.length <= 3);
});

test('explainDecision: Anteile summieren zu 1 (Fixture-Modell, mehrere Gruppen)', () => {
  const out = explainDecision(tiny, [0.4, -0.3, 1.2], 1);
  assert.ok(out.length >= 2);
  const sum = out.reduce((s, [, v]) => s + v, 0);
  assert.ok(Math.abs(sum - 1) < 0.02, `Summe ${sum}`);
  for (let i = 1; i < out.length; i++) assert.ok(out[i - 1][1] >= out[i][1]);
});

test('explainDecision: Nulleingabe ergibt leere Liste, nie NaN', () => {
  assert.deepStrictEqual(explainDecision(handModel(), [0, 0], 0), []);
});

test('jedes Merkmal aus FEATURE_NAMES hat eine Gruppe', () => {
  for (const f of FEATURE_NAMES) {
    const g = groupOf(f);
    assert.ok(typeof g === 'string' && g.length > 0, f);
  }
  assert.strictEqual(groupOf('enemy1_los'), 'Gegner in Schusslinie');
  assert.strictEqual(groupOf('enemy0_aiming'), 'Gegner zielt auf mich');
  assert.strictEqual(groupOf('enemy0_dist'), 'Gegnerposition');
  assert.strictEqual(groupOf('self_cooldown_ready'), 'Waffe bereit');
  assert.strictEqual(groupOf('self_x'), 'Eigener Zustand');
  assert.strictEqual(groupOf('prev_fire'), 'Vorige Tasten');
  assert.ok(Object.keys(FEATURE_GROUP_LABELS).length >= 9);
});

test('MLP-Policy liefert explain nur auf Wunsch', () => {
  const pol = createMlpPolicy(tiny, { greedy: true });
  const features = FEATURE_NAMES.map((_, i) => (i % 7) / 7);
  assert.strictEqual(pol.decide({}, features, Math.random).explain, undefined);
  const out = pol.decide({}, features, Math.random, { explain: true });
  assert.ok(Array.isArray(out.explain) && out.explain.length >= 1);
});

function gameWith(level, controllerPolicy) {
  const game = new Game({
    players: [
      { id: 1, name: 'H', colorIndex: 0, team: null, kind: 'human' },
      { id: 2, name: 'B', colorIndex: 1, team: null, kind: 'bot', level },
    ],
    settings: { mode: 'ffa', winType: 'time', kills: 0, minutes: 30 },
    broadcast() {}, onEnd() {}, rng: mulberry32(1),
  });
  game.brainEnabled = true;
  game.addController(new BotController({ tankId: 2, policy: controllerPolicy, decideEvery: 1 }));
  return game;
}

test('Brain-Payload: Regel-Bot hat leere Erklärung', () => {
  const game = gameWith('soldier', createPolicy('soldier', { models: {}, rng: mulberry32(1) }));
  for (let i = 0; i < 12; i++) game.step(1 / 60);
  const br = stateFor(game, 1).br;
  assert.strictEqual(br.length, 1);
  assert.deepStrictEqual(br[0][4], []);
});

test('Brain-Payload: Adaptiv-Bot nach Wechsel auf Spiegel liefert Einträge', () => {
  const stats = { botKills: 0, botDeaths: 0, humanKills: 9, humanDeaths: 0 };
  const adaptive = createAdaptivePolicy({
    available: ['rookie', 'soldier', 'mirror', 'adaptive'],
    build: (l) => (l === 'mirror' ? createMlpPolicy(tiny, { label: 'Spiegel' }) : createPolicy(l, { models: {}, rng: mulberry32(1) })),
    getStats: () => stats,
  });
  const game = gameWith('adaptive', adaptive);
  for (let i = 0; i < 31 * 60; i++) game.step(1 / 60);
  assert.strictEqual(adaptive.level, 'mirror');
  const br = stateFor(game, 1).br;
  assert.strictEqual(br[0][3], 'Adaptiv: Spiegel');
  assert.ok(br[0][4].length >= 1);
});

test('Inferenz-Benchmark: Smoke-Test liefert parsebares JSON', () => {
  const script = path.join(__dirname, '../../server/bench/inference.js');
  const out = JSON.parse(execFileSync(process.execPath, [script, '--decisions', '50', '--json'], { encoding: 'utf8' }));
  assert.strictEqual(out.decisions, 50);
  assert.strictEqual(out.budgetMs, 100);
  assert.ok(out.policies.rules.meanUs > 0);
  assert.ok(out.featuresMeanUs > 0);
});

test('explainDecision: Gradient stimmt mit finiten Differenzen überein (ReLU + Softmax)', () => {
  const rng = mulberry32(7);
  const r = () => rng() * 2 - 1;
  const features = ['ray0_dist', 'enemy0_dist', 'bullet0_dist', 'prev_fire', 'powerup_dist'];
  const H = 6;
  const model = {
    format: 'tank-mlp', version: 1, featuresVersion: 2, features,
    mean: features.map(() => 0), std: features.map(() => 1),
    layers: [
      { W: Array.from({ length: H }, () => features.map(r)), b: Array.from({ length: H }, r), activation: 'relu' },
      { W: Array.from({ length: ACTION_COUNT }, () => Array.from({ length: H }, r)), b: Array.from({ length: ACTION_COUNT }, r), activation: 'softmax' },
    ],
  };
  const logp = (x, a) => {
    let h = x;
    for (const L of model.layers) {
      const z = L.W.map((row, o) => row.reduce((s, w, i) => s + w * h[i], L.b[o]));
      h = L.activation === 'relu' ? z.map((v) => Math.max(0, v)) : z;
    }
    const mx = Math.max(...h);
    const lse = mx + Math.log(h.reduce((s, v) => s + Math.exp(v - mx), 0));
    return h[a] - lse;
  };
  const x = [0.8, -0.6, 0.45, 1.1, -0.3];
  for (const action of [0, 5, 11]) {
    const eps = 1e-6;
    const attr = x.map((xi, i) => {
      const up = x.slice(); up[i] += eps;
      const dn = x.slice(); dn[i] -= eps;
      return Math.abs(((logp(up, action) - logp(dn, action)) / (2 * eps)) * xi);
    });
    const total = attr.reduce((s, v) => s + v, 0);
    const expected = features.map((f, i) => [groupOf(f), attr[i] / total]).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const got = explainDecision(model, x, action);
    assert.strictEqual(got.length, 3);
    got.forEach(([label, share], i) => {
      assert.strictEqual(label, expected[i][0], `Aktion ${action}, Rang ${i}`);
      assert.ok(Math.abs(share - expected[i][1]) < 0.006, `Aktion ${action}: ${share} vs ${expected[i][1]}`);
    });
  }
});
