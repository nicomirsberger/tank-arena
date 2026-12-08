/**
 * Unit tests for the bot module and the ML pipeline output.
 * Start: `node test/bots.test.js` (also part of `npm test`)
 */
'use strict';
const assert = require('assert');
const C = require('../server/constants');
const P = require('../server/bots/perception');
const { observe, createMemory, FEATURE_NAMES } = require('../server/bots/observation');
const { loadModel, predict, toBits } = require('../server/bots/mlBot');
const { createBot } = require('../server/bots');
const { runMatch } = require('../server/sim');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const emptyGrid = () => Array.from({ length: C.ROWS }, () => new Array(C.COLS).fill(0));

test('Perception: ray casting hits arena border and walls exactly', () => {
  const g = emptyGrid();
  assert(Math.abs(P.rayDistance(g, 100, 100, 0) - (C.ARENA_W - 100)) < 1e-6);
  g[2][5] = 1; // wall cell x 250..300, y 100..150
  assert(Math.abs(P.rayDistance(g, 100, 125, 0) - 150) < 1e-6);
  assert.strictEqual(P.hasLineOfSight(g, 100, 125, 400, 125), false);
  assert.strictEqual(P.hasLineOfSight(g, 100, 300, 400, 300), true);
});

test('Perception: BFS finds a path around a wall and none into a wall', () => {
  const g = emptyGrid();
  for (let y = 0; y < C.ROWS - 2; y++) g[y][10] = 1; // long wall with a gap at the bottom
  const path = P.findPath(g, 125, 125, 725, 125);
  assert(path && path.length > 0);
  assert(path.every((p) => !g[Math.floor(p.y / C.CELL)][Math.floor(p.x / C.CELL)]));
  assert(path.some((p) => p.y > (C.ROWS - 2) * C.CELL), 'path must go through the gap');
  assert.strictEqual(P.findPath(g, 125, 125, 525, 125), null);
});

test('Observation: fixed length, finite values, same order as FEATURE_NAMES', () => {
  const { game } = runMatch({ bots: [{ kind: 'rule' }, { kind: 'rule' }], seed: 5, maxSeconds: 5 });
  for (const tank of game.tanks.values()) {
    const { features } = observe(game, tank, createMemory());
    assert.strictEqual(features.length, FEATURE_NAMES.length);
    assert(features.every(Number.isFinite));
  }
});

test('ML model: matches the feature list, outputs 5 probabilities, valid key bits', () => {
  const model = loadModel();
  assert(model, 'ml/models/model.json missing');
  assert.deepStrictEqual(model.feature_names, FEATURE_NAMES);
  const probs = predict(model, new Array(FEATURE_NAMES.length).fill(0));
  assert.strictEqual(probs.length, 5);
  assert(probs.every((p) => p >= 0 && p <= 1));
  // contradictory keys are never pressed together
  const bits = toBits([0.9, 0.8, 0.9, 0.95, 0.1]);
  assert.strictEqual(bits, C.KEY_LEFT | C.KEY_DOWN);
});

test('Simulation: same seed gives the identical match (reproducible experiments)', () => {
  const run = () => runMatch({ bots: [{ kind: 'rule' }, { kind: 'ml' }], seed: 42 }).result;
  const a = run();
  const b = run();
  assert.deepStrictEqual(a.ranking, b.ranking);
  assert.strictEqual(a.duration, b.duration);
});

test('Bots: rule bot and ML bot clearly beat the random baseline', () => {
  for (const kind of ['rule', 'ml']) {
    let wins = 0;
    for (let s = 0; s < 6; s++) {
      const { result } = runMatch({ bots: [{ kind }, { kind: 'random' }], seed: 7000 + s });
      if (result.winner.type === 'player' && result.winner.id === 1) wins++;
    }
    assert(wins >= 5, `${kind} won only ${wins}/6`);
  }
  assert.throws(() => createBot('unknown'));
});

(async () => {
  console.log('\nTank Arena – bot tests\n');
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`  ✔ ${t.name}`);
    } catch (e) {
      failed++;
      console.log(`  ✘ ${t.name}\n      ${e.stack.split('\n').slice(0, 3).join('\n      ')}`);
    }
  }
  console.log(failed ? `\n${failed} test(s) failed.\n` : `\nAll ${tests.length} bot tests passed.\n`);
  process.exit(failed ? 1 : 0);
})();
