const { test } = require('node:test');
const assert = require('node:assert');
const { Game } = require('../../server/game');
const { mulberry32 } = require('../../server/util/rng');
const { BotController } = require('../../server/bots/BotController');
const { createPolicy, availableLevels } = require('../../server/bots/levels');
const C = require('../../server/constants');
const { buildView } = require('../../server/bots/view');
const { actionToBits } = require('../../server/bots/actions');

function makeGame(seed, settings = {}, swap = false) {
  const players = [
    { id: 1, name: 'A', colorIndex: 0, team: null },
    { id: 2, name: 'B', colorIndex: 1, team: null },
  ];
  return new Game({
    players,
    settings: { mode: 'ffa', winType: 'kills', kills: 99, minutes: 5, ...settings },
    broadcast() {}, onEnd() {}, rng: mulberry32(seed),
  });
}

/** Freies Feld, Bot (id 1) dreht sich zum ruhenden Ziel (id 2) in 400 px Abstand. Liefert Tick des ersten Abschusses. */
function firstKillTick(level, seed) {
  const g = makeGame(seed);
  g.walls.length = 0;
  g.map.grid.forEach((row) => row.fill(0));
  const bot = g.tanks.get(1);
  const dummy = g.tanks.get(2);
  Object.assign(bot, { x: 600, y: 450, angle: 1.2 });
  Object.assign(dummy, { x: 1000, y: 450, angle: 0, protectedUntil: 0 });
  bot.protectedUntil = 0;
  g.addController(new BotController({ tankId: 1, policy: createPolicy(level) }));
  let tick = null;
  g.on('kill', (victim, killer) => { if (tick === null && killer && killer.id === 1) tick = g.tickCount; });
  for (let i = 0; i < 600 && tick === null; i++) g.step(1 / 60);
  return tick;
}

function duel(seed, soldierId, checkBits) {
  const g = makeGame(seed, { winType: 'time', minutes: 1 });
  g.nextPowerupAt = Infinity; // Fertigkeitsvergleich ohne zufällige Power-ups
  const rookieId = 3 - soldierId;
  g.addController(new BotController({ tankId: soldierId, policy: createPolicy('soldier') }));
  g.addController(new BotController({ tankId: rookieId, policy: createPolicy('rookie') }));
  const kills = { soldier: 0, rookie: 0 };
  g.on('kill', (victim, killer) => {
    if (killer && killer.id === soldierId) kills.soldier++;
    else if (killer && killer.id === rookieId) kills.rookie++;
  });
  if (checkBits) {
    const orig = g.setInput.bind(g);
    g.setInput = (id, bits) => { assert.strictEqual(bits & ~31, 0); orig(id, bits); };
  }
  for (let i = 0; i < 3600 && !g.ended; i++) g.step(1 / 60);
  return kills;
}

test('Stufen: ohne Modelle nur Rookie, Soldat und Adaptiv', () => {
  assert.deepStrictEqual(availableLevels(), ['rookie', 'soldier', 'adaptive']);
  assert.deepStrictEqual(availableLevels({}), ['rookie', 'soldier', 'adaptive']);
  assert.throws(() => createPolicy('elite'), /level not available/);
  assert.strictEqual(createPolicy('soldier').label, 'Regeln');
});

test('soldier kills stationary target', () => {
  assert.notStrictEqual(firstKillTick('soldier', 1), null);
});

test('rookie is slower', () => {
  const s = [1, 2, 3].map((seed) => firstKillTick('soldier', seed));
  const r = [1, 2, 3].map((seed) => firstKillTick('rookie', seed));
  assert.ok(s.every((x) => x !== null));
  assert.ok(r.every((x) => x !== null), 'Rookie trifft das ruhende Ziel auch');
  assert.ok(r[0] > s[0], `rookie ${r[0]} > soldier ${s[0]}`);
  assert.ok(r.reduce((a, b) => a + b) > s.reduce((a, b) => a + b));
});

test('soldier beats rookie; bot input stays within 5 bits', () => {
  let soldier = 0;
  let rookie = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const k = duel(seed, seed % 2 ? 1 : 2, seed === 1);
    soldier += k.soldier;
    rookie += k.rookie;
  }
  assert.ok(soldier > rookie * 1.5, `soldier ${soldier} vs rookie ${rookie}`);
});

test('rules: never reverses with fire while holding mines', () => {
  // Gegner direkt vor dem Bot, sehr nah (< 140 px): Regeln wollen rückwärts und feuern
  const decideWith = (mines) => {
    const g = makeGame(1);
    g.walls.length = 0;
    g.map.grid.forEach((row) => row.fill(0));
    Object.assign(g.tanks.get(1), { x: 600, y: 450, angle: 0, mines, lastShot: -10 });
    Object.assign(g.tanks.get(2), { x: 700, y: 450, angle: 0, protectedUntil: 0 });
    const policy = createPolicy('soldier', { rng: mulberry32(1) });
    const view = buildView(g, 1);
    let seen = false;
    for (let i = 0; i < 30; i++) {
      const { action } = policy.decide(view, null, () => 0.5);
      const bits = actionToBits(action);
      if (mines > 0) assert.ok(!((bits & C.KEY_DOWN) && (bits & C.KEY_FIRE)), 'back+fire mit Minen');
      else if ((bits & C.KEY_DOWN) && (bits & C.KEY_FIRE)) seen = true;
    }
    return seen;
  };
  assert.ok(decideWith(0), 'ohne Minen darf rückwärts gefeuert werden');
  decideWith(3);
});
