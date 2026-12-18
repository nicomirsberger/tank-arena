const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadModel, createMlpPolicy, forward } = require('../../server/bots/policies/mlp');
const { createPolicy, availableLevels, loadModels } = require('../../server/bots/levels');
const { FEATURE_NAMES } = require('../../server/bots/features');
const { Room } = require('../../server/room');

const FIXTURE = path.join(__dirname, '../fixtures/mlp_tiny.json');
const fixture = () => JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

/** Merkmalsvektor in voller Länge, nur die drei Fixture-Merkmale gesetzt. */
function fullFeatures(input) {
  const f = new Array(FEATURE_NAMES.length).fill(0);
  fixture().features.forEach((n, i) => { f[FEATURE_NAMES.indexOf(n)] = input[i]; });
  return f;
}

/** Schweigt die erwarteten deutschen Warnungen und liefert sie zurück. */
function quiet(fn) {
  const warns = [];
  const orig = console.warn;
  console.warn = (m) => warns.push(String(m));
  try { return { value: fn(), warns }; } finally { console.warn = orig; }
}

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'models-')); }

test('Vorwärtsdurchlauf entspricht den unabhängig berechneten Werten', () => {
  const m = loadModel(FIXTURE);
  assert.ok(m);
  const pol = createMlpPolicy(m, { greedy: true });
  const out = pol.decide({}, fullFeatures(m.meta.input), Math.random);
  assert.strictEqual(out.probs.length, 18);
  m.meta.expected.forEach((e, i) => assert.ok(Math.abs(out.probs[i] - e) < 1e-6, `Aktion ${i}`));
  assert.ok(Math.abs(out.probs.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.strictEqual(out.action, out.probs.indexOf(Math.max(...out.probs)));
  assert.strictEqual(out.action, 11);
});

test('Sampling: folgt Temperatur und rng, greedy ignoriert rng', () => {
  const m = loadModel(FIXTURE);
  const f = fullFeatures(m.meta.input);
  const sampling = createMlpPolicy(m, { temperature: 1 });
  assert.strictEqual(sampling.decide({}, f, () => 0).action, 0);
  assert.strictEqual(sampling.decide({}, f, () => 0.9999999).action, 17);
  const counts = new Array(18).fill(0);
  let s = 12345;
  const rng = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 2 ** 32; };
  for (let i = 0; i < 4000; i++) counts[createMlpPolicy(m, { temperature: 1 }).decide({}, f, rng).action]++;
  assert.ok(Math.abs(counts[11] / 4000 - m.meta.expected[11]) < 0.03);
  const sharp = createMlpPolicy(m, { temperature: 0.1 });
  assert.strictEqual(sharp.decide({}, f, () => 0.5).action, 11);
});

test('Merkmale werden über den Namen gefunden (andere Reihenfolge in features.js ist egal)', () => {
  const m = fixture();
  const x = m.meta.input.map((v, i) => (v - m.mean[i]) / m.std[i]);
  const direct = forward(m, x);
  m.meta.expected.forEach((e, i) => assert.ok(Math.abs(direct[i] - e) < 1e-6));
});

test('fehlende, kaputte oder fremde Modelle ergeben null mit deutscher Warnung', () => {
  const dir = tmpDir();
  const write = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
  const good = fs.readFileSync(FIXTURE, 'utf8');
  const bad = fixture();
  const cases = {
    missing: path.join(dir, 'gibt-es-nicht.json'),
    truncated: write('trunc.json', good.slice(0, good.length / 2)),
    empty: write('empty.json', ''),
    notjson: write('x.json', 'hallo'),
    wrongFormat: write('fmt.json', JSON.stringify({ ...bad, format: 'andere' })),
    unknownFeature: write('feat.json', JSON.stringify({ ...bad, features: ['self_x', 'gibt_es_nicht', 'self_y'] })),
    wrongWidth: write('width.json', JSON.stringify({ ...bad, mean: [0, 0] })),
    wrongActions: write('act.json', JSON.stringify({ ...bad, layers: [bad.layers[0], { W: [[1, 1, 1, 1]], b: [0], activation: 'softmax' }] })),
    wrongFeaturesVersion: write('fv.json', JSON.stringify({ ...bad, featuresVersion: 1 })),
    noFeaturesVersion: write('nofv.json', JSON.stringify({ ...bad, featuresVersion: undefined })),
    nan: write('nan.json', JSON.stringify({ ...bad, layers: [{ ...bad.layers[0], b: [null, 0, 0, 0] }, bad.layers[1]] })),
  };
  for (const [name, p] of Object.entries(cases)) {
    const { value, warns } = quiet(() => loadModel(p));
    assert.strictEqual(value, null, name);
    assert.strictEqual(warns.length, 1, name);
    assert.match(warns[0], /Modell/, name);
  }
  assert.match(quiet(() => loadModel(cases.wrongFeaturesVersion)).warns[0], /Merkmalsversion/);
  assert.strictEqual(quiet(() => loadModel(null)).value, null);
  assert.strictEqual(quiet(() => loadModel({ format: 'tank-mlp' })).value, null);
});

test('Stufen: availableLevels, loadModels und createPolicy mit/ohne Modell', () => {
  assert.deepStrictEqual(availableLevels({}), ['rookie', 'soldier', 'adaptive']);
  const m = loadModel(FIXTURE);
  assert.deepStrictEqual(availableLevels({ mirror: m }), ['rookie', 'soldier', 'mirror', 'adaptive']);
  assert.deepStrictEqual(availableLevels({ mirror: m, elite: m }), ['rookie', 'soldier', 'mirror', 'elite', 'adaptive']);
  assert.throws(() => createPolicy('mirror', { models: {} }), /level not available/);
  assert.strictEqual(createPolicy('mirror', { models: { mirror: m } }).decide({}, fullFeatures(m.meta.input), Math.random).label, 'Spiegel');
  const elite = createPolicy('elite', { models: { elite: m } });
  const f = fullFeatures(m.meta.input);
  // Elite zieht seine Aktion wie der Mirror (greedy würde nie schießen): gleiche Zufallszahl -> gleiche Aktion
  const mirror = createPolicy('mirror', { models: { mirror: m } });
  for (const r of [0, 0.3, 0.6, 0.99]) assert.strictEqual(elite.decide({}, f, () => r).action, mirror.decide({}, f, () => r).action);

  const dir = tmpDir();
  fs.copyFileSync(FIXTURE, path.join(dir, 'mirror.json'));
  fs.writeFileSync(path.join(dir, 'elite.json'), '{ kaputt');
  const { value, warns } = quiet(() => loadModels(dir));
  assert.deepStrictEqual(Object.keys(value), ['mirror']);
  assert.strictEqual(warns.length, 1);
  assert.deepStrictEqual(Object.keys(loadModels(path.join(dir, 'nirgends'))), []);
});

test('Room: Server startet ohne/mit defekten Modellen; Stufe gesperrt, Neuladen beim Partiestart', () => {
  const dir = tmpDir();
  const room = new Room({ recordDir: null, modelsDir: dir });
  const avail = () => room.models && availableLevels(room.models);
  assert.deepStrictEqual(avail(), ['rookie', 'soldier', 'adaptive']);
  fs.writeFileSync(path.join(dir, 'mirror.json'), fs.readFileSync(FIXTURE, 'utf8').slice(0, 100));
  assert.deepStrictEqual(quiet(() => (room.loadModels(), avail())).value, ['rookie', 'soldier', 'adaptive']);
  fs.copyFileSync(FIXTURE, path.join(dir, 'mirror.json'));
  room.loadModels();
  assert.ok(avail().includes('mirror'));
});

test('Room: Rückkehr in die Lobby lädt die Modelle neu (frisch trainierte Stufe ohne Neustart)', () => {
  const dir = tmpDir();
  const room = new Room({ recordDir: null, modelsDir: dir });
  const sent = [];
  const ws = { readyState: 1, send: (m) => sent.push(JSON.parse(m)) };
  room.clients.add(ws);
  room.onMessage(ws, JSON.stringify({ t: 'join', name: 'Anna' }));
  assert.ok(ws.playerId);
  room.phase = 'results';
  fs.copyFileSync(FIXTURE, path.join(dir, 'mirror.json'));
  room.onMessage(ws, JSON.stringify({ t: 'toLobby' }));
  assert.strictEqual(room.phase, 'lobby');
  const lobby = sent.filter((m) => m.t === 'lobby').pop();
  assert.ok(lobby.botLevels.find((l) => l.id === 'mirror').available);
});
