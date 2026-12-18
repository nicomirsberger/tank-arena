const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAdaptivePolicy } = require('../../server/bots/policies/adaptive');
const { availableLevels, createPolicy } = require('../../server/bots/levels');
const { loadModel } = require('../../server/bots/policies/mlp');
const { BotController } = require('../../server/bots/BotController');
const { Game } = require('../../server/game');
const { mulberry32 } = require('../../server/util/rng');
const { createServer } = require('../../server');
const { createBotController } = require('../../server/bots/factory');

const model = loadModel(path.join(__dirname, '../fixtures/mlp_tiny.json'));
const ALL = availableLevels({ mirror: model, elite: model });

function make(available, stats) {
  const used = [];
  const p = createAdaptivePolicy({
    available,
    build: (l) => ({ decide: () => { used.push(l); return { action: 0, label: l }; } }),
    getStats: () => stats.cur,
  });
  const at = (t) => p.decide({ t }, [], Math.random);
  return { p, at, used };
}
const zero = { botKills: 0, botDeaths: 0, humanKills: 0, humanDeaths: 0 };

test('Adaptiv startet bei Soldat und prüft erst nach 30 s', () => {
  const stats = { cur: { ...zero, humanKills: 5 } };
  const { p, at } = make(ALL, stats);
  assert.strictEqual(at(1).label, 'Adaptiv: Soldat');
  assert.strictEqual(at(29.9).label, 'Adaptiv: Soldat');
  assert.strictEqual(at(30).label, 'Adaptiv: Spiegel');
  assert.strictEqual(p.level, 'mirror');
  assert.strictEqual(at(45).label, 'Adaptiv: Spiegel'); // nächste Prüfung erst bei 60 s
});

test('Menschen +2 -> höher bis Elite, Bot +2 -> tiefer bis Rookie, nie außerhalb der Leiter', () => {
  const stats = { cur: { ...zero, humanKills: 2 } };
  const { at } = make(ALL, stats);
  const seen = [];
  let t = 0;
  for (let i = 0; i < 5; i++) { t += 30; seen.push(at(t).label); }
  assert.deepStrictEqual(seen, ['Mirror', 'Elite', 'Elite', 'Elite', 'Elite'].map((x) => ({ Mirror: 'Adaptiv: Spiegel', Elite: 'Adaptiv: Elite' })[x]));
  stats.cur = { ...zero, botKills: 2 };
  const down = [];
  for (let i = 0; i < 5; i++) { t += 30; down.push(at(t).label); }
  assert.deepStrictEqual(down, ['Adaptiv: Spiegel', 'Adaptiv: Soldat', 'Adaptiv: Rookie', 'Adaptiv: Rookie', 'Adaptiv: Rookie']);
});

test('Knapper Vorsprung (1) ändert nichts; ohne Modelle bleibt es bei Rookie/Soldat', () => {
  const stats = { cur: { ...zero, humanKills: 1 } };
  const { at } = make(ALL, stats);
  assert.strictEqual(at(30).label, 'Adaptiv: Soldat');
  const none = make(availableLevels({}), { cur: { ...zero, humanKills: 9 } });
  assert.strictEqual(none.at(30).label, 'Adaptiv: Soldat'); // schon oberste Stufe der Leiter
  assert.strictEqual(none.at(60).label, 'Adaptiv: Soldat');
  const only = make(['rookie', 'soldier', 'elite', 'adaptive'], { cur: { ...zero, humanKills: 9 } });
  assert.strictEqual(only.at(30).label, 'Adaptiv: Elite'); // Spiegel übersprungen
});

test('createPolicy("adaptive") funktioniert ohne Modelle und ohne getStats', () => {
  const pol = createPolicy('adaptive', { models: {}, rng: Math.random });
  assert.strictEqual(pol.name, 'adaptive');
});

test('BotController zählt Abschüsse der letzten 60 s (Bot = eigener Panzer, Mensch = kind human)', () => {
  const game = new Game({
    players: [
      { id: 1, name: 'H', colorIndex: 0, team: null, kind: 'human' },
      { id: 2, name: 'B', colorIndex: 1, team: null, kind: 'bot', level: 'adaptive' },
      { id: 3, name: 'C', colorIndex: 2, team: null, kind: 'bot', level: 'soldier' },
    ],
    settings: { mode: 'ffa', winType: 'time', kills: 0, minutes: 30 },
    broadcast() {}, onEnd() {}, rng: mulberry32(1),
  });
  let seen;
  const ctrl = new BotController({
    tankId: 2, decideEvery: 6,
    policyFactory: (getStats) => ({ name: 'x', needsStats: true, decide: () => { seen = getStats(); return { action: 0 }; } }),
  });
  game.addController(ctrl);
  game.step(1 / 60);
  const { kill } = require('../../server/game/bullets');
  const [h, b, c] = [1, 2, 3].map((i) => game.tanks.get(i));
  kill(game, c, h);   // Mensch tötet anderen Bot: zählt nicht
  kill(game, h, b);   // dieser Bot tötet Mensch
  kill(game, b, c);   // anderer Bot tötet diesen: zählt nicht
  kill(game, b, h);   // Mensch tötet diesen Bot
  kill(game, c, c);   // Selbsttreffer zählt nicht
  assert.deepStrictEqual(ctrl.getStats(), { botKills: 1, botDeaths: 1, humanKills: 1, humanDeaths: 1 });
  game.time += 61;
  assert.deepStrictEqual(ctrl.getStats(), zero);
  assert.ok(seen === undefined || typeof seen === 'object');
});

test('Server startet mit defektem Modell; Elite gesperrt; Elite-Bot ohne Modell fällt auf Soldat zurück', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'));
  fs.writeFileSync(path.join(dir, 'elite.json'), '{"format":"tank-mlp"');
  const warn = console.warn;
  const warns = [];
  console.warn = (m) => warns.push(String(m));
  let srv;
  try {
    srv = await createServer({ port: 0, host: '127.0.0.1', recordDir: null, modelsDir: dir });
    assert.deepStrictEqual(Object.keys(srv.room.models), []);
    assert.ok(!availableLevels(srv.room.models).includes('elite'));
    // Partie mit einem Bot der (inzwischen) fehlenden Stufe: kein Absturz
    const game = new Game({
      players: [{ id: 1, name: 'A', colorIndex: 0, team: null, kind: 'bot', level: 'elite' }, { id: 2, name: 'B', colorIndex: 1, team: null, kind: 'bot', level: 'mirror' }],
      settings: { mode: 'ffa', winType: 'time', kills: 0, minutes: 5 }, broadcast() {}, onEnd() {}, rng: mulberry32(2), models: srv.room.models,
    });
    game.addController(createBotController(game, game.tanks.get(1), mulberry32(1)));
    game.addController(createBotController(game, game.tanks.get(2), mulberry32(2)));
    for (let i = 0; i < 600; i++) game.step(1 / 60);
  } finally {
    console.warn = warn;
    if (srv) await srv.close();
  }
  assert.ok(warns.some((w) => /Modell/.test(w)));
});

test('Menschen, die sich gegenseitig abschießen, ändern die Adaptiv-Stufe nicht; Nicht-Adaptiv sammelt nichts', () => {
  const game = new Game({
    players: [
      { id: 1, name: 'H1', colorIndex: 0, team: null, kind: 'human' },
      { id: 2, name: 'H2', colorIndex: 1, team: null, kind: 'human' },
      { id: 3, name: 'B', colorIndex: 2, team: null, kind: 'bot', level: 'adaptive' },
      { id: 4, name: 'S', colorIndex: 3, team: null, kind: 'bot', level: 'soldier' },
    ],
    settings: { mode: 'ffa', winType: 'time', kills: 0, minutes: 30 },
    broadcast() {}, onEnd() {}, rng: mulberry32(1),
  });
  const adaptive = createBotController(game, game.tanks.get(3), mulberry32(1));
  const plain = createBotController(game, game.tanks.get(4), mulberry32(2));
  game.addController(adaptive);
  game.addController(plain);
  game.step(1 / 60);
  const { kill } = require('../../server/game/bullets');
  const [h1, h2] = [1, 2].map((i) => game.tanks.get(i));
  for (let i = 0; i < 6; i++) { kill(game, h2, h1); kill(game, h1, h2); }
  assert.deepStrictEqual(adaptive.getStats(), zero);
  assert.strictEqual(adaptive.policy.level, 'soldier');
  assert.strictEqual(plain.listening, false);
  assert.strictEqual(plain.kills.length, 0);
});
