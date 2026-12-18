const { test } = require('node:test');
const assert = require('node:assert');
const { Game } = require('../../server/game');
const { mulberry32 } = require('../../server/util/rng');
const { stateFor } = require('../../server/game/net');
const { buildView } = require('../../server/bots/view');
const { applyPowerup } = require('../../server/game/powerups');
const C = require('../../server/constants');

const DT = 1 / 60;

function makeGame(teams = false) {
  const g = new Game({
    players: [
      { id: 1, name: 'A', colorIndex: 0, team: teams ? 0 : null },
      { id: 2, name: 'B', colorIndex: 1, team: teams ? (teams === 'same' ? 0 : 1) : null },
    ],
    settings: { mode: teams ? 'teams' : 'ffa', winType: 'kills', kills: 50, minutes: 5 },
    broadcast() {},
    onEnd() {},
    rng: mulberry32(3),
  });
  g.walls = [];
  g.nextPowerupAt = 1e9;
  return g;
}

const run = (g, secs) => { for (let i = 0; i < Math.round(secs * 60); i++) g.step(DT); };
const place = (tk, x, y, angle = 0) => Object.assign(tk, { x, y, angle, protectedUntil: 0 });

test('Power-up-Typen: sechs, Abprall nutzt POWERUP_DURATION', () => {
  assert.deepStrictEqual(C.POWERUP_TYPES, ['shield', 'rapid', 'speed', 'ricochet', 'mine', 'cloak']);
  const g = makeGame();
  applyPowerup(g, g.tanks.get(1), 'ricochet');
  assert.strictEqual(g.tanks.get(1).ricochetUntil, C.POWERUP_DURATION);
});

test('Abprall: Kugel überlebt 3 Abpraller und stirbt am vierten', () => {
  const g = makeGame();
  const a = g.tanks.get(1);
  place(a, 800, 450, Math.PI / 2);
  place(g.tanks.get(2), 100, 100, 0);
  applyPowerup(g, a, 'ricochet');
  g.setInput(1, C.KEY_FIRE);
  g.step(DT);
  g.setInput(1, 0);
  assert.strictEqual(g.bullets[0].maxBounces, 3);
  g.bullets[0].born = 1e6; // Lebensdauer ausschalten, nur Abpraller zählen
  place(a, 100, 850, 0); // aus der Flugbahn
  let bounces = 0;
  let fizzled = false;
  for (let i = 0; i < 600 && !fizzled; i++) {
    g.events = [];
    g.step(DT);
    bounces += g.events.filter((e) => e[0] === 'bounce').length;
    fizzled = g.events.some((e) => e[0] === 'fizzle');
  }
  assert.strictEqual(bounces, 3);
  assert.ok(fizzled);
});

test('Mine: Aufnahme gibt 3, Abwurf ohne Kugel, Treffer nur wenn scharf', () => {
  const g = makeGame();
  const a = g.tanks.get(1);
  const b = g.tanks.get(2);
  place(a, 800, 450, 0);
  place(b, 100, 100, 0);
  applyPowerup(g, a, 'mine');
  assert.strictEqual(a.mines, 3);
  g.setInput(1, C.KEY_DOWN | C.KEY_FIRE);
  g.step(DT);
  g.setInput(1, 0);
  assert.strictEqual(a.mines, 2);
  assert.strictEqual(g.bullets.length, 0);
  assert.strictEqual(g.mines.length, 1);
  const m = g.mines[0];
  assert.ok(m.x < a.x);
  // eigener Panzer löst nie aus
  place(a, m.x, m.y);
  run(g, 1.2);
  assert.strictEqual(g.mines.length, 1);
  assert.ok(a.alive);
  // Gegner über unscharfer Mine überlebt
  m.born = g.time;
  place(b, m.x, m.y);
  run(g, 0.5);
  assert.ok(b.alive);
  assert.strictEqual(g.mines.length, 1);
  // scharf: Gegner stirbt, Besitzer ist Killer
  const events = [];
  g.on('kill', (v, k) => events.push([v.id, k.id]));
  run(g, 0.7);
  assert.ok(!b.alive);
  assert.deepStrictEqual(events, [[2, 1]]);
  assert.strictEqual(g.mines.length, 0);
});

test('Mine: Schild absorbiert, Mine verfällt nach 20 s', () => {
  const g = makeGame();
  const b = g.tanks.get(2);
  place(g.tanks.get(1), 100, 100);
  place(b, 800, 450);
  g.mines.push({ id: 1, owner: 1, team: null, x: 800, y: 450, born: -5 });
  applyPowerup(g, b, 'shield');
  g.step(DT);
  assert.ok(b.alive);
  assert.strictEqual(b.shieldUntil, 0);
  g.mines.push({ id: 2, owner: 1, team: null, x: 400, y: 700, born: g.time });
  run(g, C.MINE_LIFETIME - 1);
  assert.strictEqual(g.mines.length, 1);
  run(g, 1.2);
  assert.strictEqual(g.mines.length, 0);
});

test('Tod löscht getragene Minen und Timer', () => {
  const g = makeGame();
  const a = g.tanks.get(1);
  place(a, 800, 450);
  place(g.tanks.get(2), 100, 100);
  applyPowerup(g, a, 'mine');
  applyPowerup(g, a, 'cloak');
  applyPowerup(g, a, 'ricochet');
  g.bullets.push({ id: 1, owner: 2, team: null, x: a.x, y: a.y, vx: 0, vy: 0, born: g.time, bounces: 0, maxBounces: 1 });
  g.step(DT);
  assert.ok(!a.alive);
  assert.strictEqual(a.mines, 0);
  assert.strictEqual(a.cloakUntil, 0);
  assert.strictEqual(a.ricochetUntil, 0);
});

test('Tarnung: Gegner sieht Panzer nicht, Besitzer mit Flag 8, Schuss enttarnt 0,5 s', () => {
  const g = makeGame();
  const a = g.tanks.get(1);
  place(a, 800, 450, 0);
  place(g.tanks.get(2), 100, 100);
  applyPowerup(g, a, 'cloak');
  g.step(DT);
  assert.ok(!stateFor(g, 2).p.some((e) => e[0] === 1));
  const own = stateFor(g, 1).p.find((e) => e[0] === 1);
  assert.ok(own[4] & 8);
  assert.ok(own[10] > 0);
  assert.strictEqual(buildView(g, 2).enemies.length, 0);
  g.setInput(1, C.KEY_FIRE);
  g.step(DT);
  g.setInput(1, 0);
  const seen = stateFor(g, 2).p.find((e) => e[0] === 1);
  assert.ok(seen && !(seen[4] & 8));
  assert.strictEqual(buildView(g, 2).enemies.length, 1);
  run(g, C.CLOAK_REVEAL + 0.1);
  assert.ok(!stateFor(g, 2).p.some((e) => e[0] === 1));
  run(g, C.CLOAK_DURATION);
  assert.ok(stateFor(g, 2).p.some((e) => e[0] === 1));
});

test('Bot-Gehirn verrät getarnte Gegner nicht', () => {
  const g = makeGame();
  place(g.tanks.get(1), 800, 450);
  place(g.tanks.get(2), 100, 100);
  g.brainEnabled = true;
  g.addController({ tankId: 2, last: { action: 3, probs: null, label: 'Soldat' }, tick() {} });
  g.step(DT);
  assert.deepStrictEqual(stateFor(g, 1).br.map((e) => e[0]), [2]);
  applyPowerup(g, g.tanks.get(2), 'cloak');
  g.step(DT);
  assert.deepStrictEqual(stateFor(g, 1).br, []);
  assert.deepStrictEqual(stateFor(g, 2).br.map((e) => e[0]), [2]);
  assert.deepStrictEqual(stateFor(g, null).br.map((e) => e[0]), [2]);
});

test('Tarnung: Teamkamerad sieht den getarnten Panzer', () => {
  const g = makeGame('same');
  place(g.tanks.get(1), 800, 450);
  place(g.tanks.get(2), 100, 100);
  applyPowerup(g, g.tanks.get(1), 'cloak');
  g.step(DT);
  assert.ok(stateFor(g, 2).p.some((e) => e[0] === 1 && (e[4] & 8)));
});

test('Minen im Zustand: eigene immer, fremde nur im Umkreis von 80 px', () => {
  const g = makeGame();
  place(g.tanks.get(1), 800, 450);
  place(g.tanks.get(2), 100, 100);
  g.mines.push({ id: 1, owner: 1, team: null, x: 780, y: 450, born: 0 });
  assert.deepStrictEqual(stateFor(g, 1).m, [[1, 780, 450, 1]]);
  assert.deepStrictEqual(stateFor(g, 2).m, []);
  place(g.tanks.get(2), 780, 520);
  assert.deepStrictEqual(stateFor(g, 2).m, [[1, 780, 450, 2]]);
  assert.strictEqual(buildView(g, 2).mines.length, 1);
});
