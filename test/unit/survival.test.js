const { test } = require('node:test');
const assert = require('node:assert');
const { Game } = require('../../server/game');
const { kill } = require('../../server/game/bullets');
const { mulberry32 } = require('../../server/util/rng');
const C = require('../../server/constants');

/** Überlebensmodus ohne echte Bots: Stub-Fabrik zählt nur die erzeugten Controller. */
function makeSurvival(humans = 1, opts = {}) {
  const made = [];
  const results = [];
  const players = [];
  for (let i = 1; i <= humans; i++) players.push({ id: i, name: 'H' + i, colorIndex: i - 1, team: null });
  const game = new Game({
    players,
    settings: { mode: 'survival', winType: 'kills', kills: 10, minutes: 5 },
    broadcast() {},
    onEnd: (r) => results.push(r),
    rng: mulberry32(7),
    botFactory: (g, tank) => { made.push(tank.level); return { tankId: tank.id, tick() {} }; },
    ...opts,
  });
  return { game, made, results };
}

const bots = (g) => [...g.tanks.values()].filter((t) => t.kind === 'bot');
const liveBots = (g) => bots(g).filter((t) => t.alive);
const run = (g, seconds) => { for (let i = 0; i < seconds * 60 && !g.ended; i++) g.step(1 / 60); };
const clearWave = (g, killerId = 1) => liveBots(g).forEach((b) => kill(g, b, g.tanks.get(killerId)));

test('Welle 1: 2 Bots (Rookie), Menschen in Team 0, Bots ab Id 1000, keine Zeitgrenze', () => {
  const { game, made } = makeSurvival(1);
  assert.strictEqual(game.sv.wave, 1);
  const b = bots(game);
  assert.strictEqual(b.length, 2);
  assert.ok(b.every((t) => t.id >= 1000 && t.team === 1 && t.level === 'rookie' && /^Welle 1 · Rookie$/.test(t.name)));
  assert.strictEqual(game.tanks.get(1).team, 0);
  assert.strictEqual(game.timeLimit, null);
  assert.strictEqual(game.controllers.length, 2);
  assert.deepStrictEqual(made, ['rookie', 'rookie']);
});

test('Welle besiegt: Pause 5 s, dann Welle 2 mit 3 Bots; Power-up in der Pause; Ereignis wave', () => {
  const { game } = makeSurvival(1);
  clearWave(game);
  assert.strictEqual(game.tanks.get(1).kills, 2);
  game.step(1 / 60);
  assert.deepStrictEqual(game.events.find((e) => e[0] === 'wave'), ['wave', 2, 5]);
  assert.strictEqual(game.powerups.length, 1);
  assert.strictEqual(bots(game).length, 0);
  assert.strictEqual(game.controllers.length, 0);
  run(game, 4.5);
  assert.strictEqual(game.sv.wave, 1, 'Pause läuft noch');
  run(game, 1);
  assert.strictEqual(game.sv.wave, 2);
  assert.strictEqual(liveBots(game).length, 3);
});

test('Stufen je Welle: 1-2 Rookie, 3-4 Soldat, ab 5 nur verfügbare Stufen', () => {
  const { game } = makeSurvival(1);
  const levels = [];
  for (let n = 1; n <= 6; n++) {
    levels.push(new Set(bots(game).map((b) => b.level)));
    clearWave(game);
    run(game, 5.2);
  }
  assert.deepStrictEqual(levels.map((s) => [...s].join()), ['rookie', 'rookie', 'soldier', 'soldier', 'soldier', 'soldier']);
  // Mit Modellen werden mirror/elite gemischt
  const { game: g2 } = makeSurvival(1, { models: { mirror: {}, elite: {} } });
  const orig = require('../../server/bots/levels');
  const saved = orig.availableLevels;
  orig.availableLevels = () => ['rookie', 'soldier', 'mirror', 'elite'];
  try {
    for (let n = 1; n <= 5; n++) { clearWave(g2); run(g2, 5.2); }
    const lv = new Set(bots(g2).map((b) => b.level));
    assert.ok(lv.has('mirror') || lv.has('elite'), [...lv].join());
  } finally { orig.availableLevels = saved; }
});

test('Mit 4 Menschen: Welle 5 hat min(6, 3) = 3 Bots, keine Friendly-Fire-Schäden', () => {
  const { game } = makeSurvival(4);
  for (let n = 1; n < 5; n++) { clearWave(game); run(game, 5.2); }
  assert.strictEqual(game.sv.wave, 5);
  assert.strictEqual(liveBots(game).length, 3);
  const [a, b] = [game.tanks.get(1), game.tanks.get(2)];
  assert.strictEqual(game.mode.canDamage(game, a, b), false);
  assert.strictEqual(game.mode.canDamage(game, a, a), true);
  assert.strictEqual(game.mode.canDamage(game, liveBots(game)[0], a), true);
  assert.strictEqual(game.mode.canDamage(game, liveBots(game)[0], liveBots(game)[1]), false);
});

test('Drei Tode: kein Respawn mehr, Spiel endet mit reason survival, waves und Kills', () => {
  const { game, results } = makeSurvival(1);
  const me = game.tanks.get(1);
  kill(game, liveBots(game)[0], me); // 1 Abschuss
  const killer = liveBots(game)[0];
  kill(game, me, killer);
  assert.strictEqual(game.sv.lives[1], 2);
  run(game, 3.5);
  assert.ok(me.alive, 'Respawn mit Leben');
  kill(game, me, killer);
  run(game, 3.5);
  assert.ok(me.alive);
  assert.strictEqual(results.length, 0);
  kill(game, me, killer); // drittes Leben weg
  assert.strictEqual(game.sv.lives[1], 0);
  assert.strictEqual(results.length, 1);
  const r = results[0];
  assert.strictEqual(r.reason, 'survival');
  assert.strictEqual(r.waves, 1);
  assert.deepStrictEqual(r.ranking.map((x) => [x.id, x.kills]), [[1, 1]]);
  assert.strictEqual(game.ended, true);
});

test('Mehrere Menschen: Spiel endet erst, wenn alle ohne Leben oder getrennt sind', () => {
  const { game, results } = makeSurvival(2);
  const [a, b] = [game.tanks.get(1), game.tanks.get(2)];
  game.sv.lives[1] = 1;
  kill(game, a, liveBots(game)[0]);
  assert.strictEqual(results.length, 0, 'b lebt noch');
  assert.strictEqual(game.mode.shouldRespawn(game, a), false);
  game.removePlayer(2);
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].reason, 'survival');
  assert.ok(b);
});

test('Bots respawnen nicht; Zustand enthält sv', () => {
  const { game } = makeSurvival(1);
  const b = liveBots(game)[0];
  assert.strictEqual(game.mode.shouldRespawn(game, b), false);
  const { stateFor } = require('../../server/game/net');
  const s = stateFor(game, 1);
  assert.deepStrictEqual(s.sv, { wave: 1, lives: { 1: C.SURVIVAL_LIVES }, nextIn: 0 });
  clearWave(game);
  game.step(1 / 60);
  assert.ok(stateFor(game, 1).sv.nextIn > 4.9);
});

test('Wellen-Bots werden mit der echten Fabrik als BotController angelegt', () => {
  const g = new Game({
    players: [{ id: 1, name: 'A', colorIndex: 0, team: null }],
    settings: { mode: 'survival', winType: 'kills', kills: 10, minutes: 5 },
    broadcast() {}, onEnd() {}, rng: mulberry32(3),
  });
  assert.strictEqual(g.controllers.length, 2);
  assert.ok(g.controllers.every((c) => c.policy && c.tankId >= 1000));
  run(g, 2);
});
