const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');
const C = require('../../server/constants');
const { generateMap, isFullyConnected } = require('../../server/map');
const { mulberry32 } = require('../../server/util/rng');
const { createScriptedPolicy } = require('../../server/bots/policies/scripted');

const RUNNER = path.join(__dirname, '../../server/headless/runner.js');
const walls = (g) => g.flat().reduce((a, v) => a + (v ? 1 : 0), 0);

function run(lines) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [RUNNER], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => (code !== 0 ? reject(new Error(`exit ${code}: ${err}`))
      : resolve(out.trim().split('\n').map((l) => JSON.parse(l)))));
    p.stdin.end([...lines, { cmd: 'quit' }].map((l) => JSON.stringify(l)).join('\n') + '\n');
  });
}

test('Standardkarte bleibt bei gleichem Seed gleich (mit und ohne Optionen)', () => {
  const a = generateMap(mulberry32(5));
  const b = generateMap(mulberry32(5), { style: 'standard' });
  assert.deepStrictEqual(a.grid, b.grid);
});

test('open hat keine inneren Hindernisse', () => {
  const m = generateMap(mulberry32(3), { style: 'open' });
  assert.strictEqual(walls(m.grid), 0);
  assert.deepStrictEqual(m.walls, []);
});

test('dense hat mehr Wandfläche als standard (gleicher Seed) und bleibt symmetrisch und erreichbar', () => {
  let std = 0;
  let dense = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const s = generateMap(mulberry32(seed));
    const d = generateMap(mulberry32(seed), { style: 'dense' });
    std += walls(s.grid);
    dense += walls(d.grid);
    assert.ok(walls(d.grid) > walls(s.grid), `Seed ${seed}`);
    for (let y = 0; y < C.ROWS; y++) {
      for (let x = 0; x < C.COLS; x++) assert.strictEqual(d.grid[y][x], d.grid[y][C.COLS - 1 - x]);
    }
  }
  assert.ok(dense > 1.3 * std, `dense ${dense} vs standard ${std}`);
});

test('alle Stile sind vollständig erreichbar', () => {
  for (const style of ['standard', 'open', 'dense']) {
    for (const seed of [1, 2, 3]) assert.ok(isFullyConnected(generateMap(mulberry32(seed), { style }).grid), `${style} ${seed}`);
  }
});

test('unbekannter Kartenstil und unbekannter Scripted-Bot -> ok:false', async () => {
  const bots = [{ policy: 'rules', level: 'soldier' }, { policy: 'rules', level: 'soldier' }];
  const res = await run([
    { cmd: 'match', seed: 1, seconds: 2, mapStyle: 'foo', bots },
    { cmd: 'match', seed: 1, seconds: 2, bots: [{ policy: 'scripted', name: 'nope' }, bots[0]] },
    { cmd: 'match', seed: 1, seconds: 2, mapStyle: 'open', bots },
  ]);
  assert.deepStrictEqual(res.slice(0, 3).map((r) => r.ok), [false, false, true]);
});

test('Soldat gegen Camper: Camper bewegt sich nicht, Soldat fährt', async () => {
  const [r] = await run([{ cmd: 'match', seed: 2, seconds: 30, bots: [{ policy: 'rules', level: 'soldier' }, { policy: 'scripted', name: 'camper' }] }]);
  assert.strictEqual(r.ok, true);
  assert.ok(r.result.bots[1].distance < 50, `Camper fuhr ${r.result.bots[1].distance} px`);
  assert.ok(r.result.bots[0].distance > 100);
});

test('Random-Bot spielt, gleicher Seed gleiches Ergebnis', async () => {
  const cmd = { cmd: 'match', seed: 4, seconds: 10, mapStyle: 'dense', bots: [{ policy: 'rules', level: 'soldier' }, { policy: 'scripted', name: 'random' }] };
  const [a, b] = await run([cmd, cmd]);
  assert.strictEqual(a.ok, true);
  assert.deepStrictEqual(a.result, b.result);
});

test('createScriptedPolicy: unbekannter Name wirft, Aktionen sind gültig', () => {
  assert.throws(() => createScriptedPolicy('nope'));
  const rnd = createScriptedPolicy('random');
  const rng = mulberry32(1);
  for (let i = 0; i < 50; i++) {
    const { action } = rnd.decide({ enemies: [] }, [], rng);
    assert.ok(Number.isInteger(action) && action >= 0 && action < 18);
  }
});

test('dense hat für Seeds 1-50 nie 0 innere Wände (kein stiller Leer-Fallback)', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const m = generateMap(mulberry32(seed), { style: 'dense' });
    assert.ok(walls(m.grid) > 0, `Seed ${seed}`);
    assert.notStrictEqual(m.attempts, -1, `Seed ${seed}`);
  }
});

test('Runner meldet mapFallback im Ergebnis', async () => {
  const [r] = await run([{ cmd: 'match', seed: 1, seconds: 2, mapStyle: 'dense', bots: [{ policy: 'rules' }, { policy: 'rules' }] }]);
  assert.strictEqual(r.result.mapFallback, null);
});
