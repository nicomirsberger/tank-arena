const { test } = require('node:test');
const assert = require('node:assert');
const { Game } = require('../../server/game');
const { mulberry32 } = require('../../server/util/rng');
const { generateMap } = require('../../server/map');
const C = require('../../server/constants');
const { ACTION_COUNT, actionToBits, bitsToAction } = require('../../server/bots/actions');
const { buildView } = require('../../server/bots/view');
const { FEATURE_NAMES, extractFeatures, hasLineOfSight } = require('../../server/bots/features');
const { findPath } = require('../../server/bots/pathfinding');
const { BotController } = require('../../server/bots/BotController');

function makeGame(seed = 1, settings = {}) {
  return new Game({
    players: [
      { id: 1, name: 'A', colorIndex: 0, team: null },
      { id: 2, name: 'B', colorIndex: 1, team: null },
    ],
    settings: { mode: 'ffa', winType: 'kills', kills: 5, minutes: 5, ...settings },
    broadcast() {},
    onEnd() {},
    rng: mulberry32(seed),
  });
}

test('Aktionen: Hin- und Rückumwandlung, nur 5 Bits', () => {
  assert.strictEqual(ACTION_COUNT, 18);
  for (let i = 0; i < ACTION_COUNT; i++) {
    assert.strictEqual(bitsToAction(actionToBits(i)), i);
    assert.strictEqual(actionToBits(i) & ~31, 0);
  }
  assert.strictEqual(bitsToAction(C.KEY_LEFT | C.KEY_RIGHT | C.KEY_FIRE), 1);
  assert.strictEqual(bitsToAction(C.KEY_UP | C.KEY_DOWN), 0);
  assert.strictEqual(actionToBits(1 * 6 + 1 * 2 + 1), C.KEY_LEFT | C.KEY_UP | C.KEY_FIRE);
});

test('View: tote und getarnte Gegner fehlen, eigene Schüsse markiert, keine Eingaben', () => {
  const g = makeGame();
  g.tanks.get(2).input = C.KEY_FIRE;
  assert.strictEqual(buildView(g, 1).enemies.length, 1);
  g.tanks.get(2).alive = false;
  assert.strictEqual(buildView(g, 1).enemies.length, 0);
  g.tanks.get(2).alive = true;
  g.tanks.get(2).cloakUntil = g.time + 5;
  assert.strictEqual(buildView(g, 1).enemies.length, 0);
  g.tanks.get(2).cloakUntil = 0;
  g.bullets.push({ id: 90, owner: 1, team: null, x: 10, y: 10, vx: 1, vy: 0, bounces: 0 });
  g.bullets.push({ id: 91, owner: 2, team: null, x: 10, y: 10, vx: 1, vy: 0, bounces: 0 });
  const v = buildView(g, 1);
  assert.deepStrictEqual(v.bullets.map((b) => [b.own, b.dangerous]), [[true, false], [false, true]]);
  assert.ok(!JSON.stringify(v).includes('input'));
});

test('View: Teamschüsse sind nicht gefährlich, eigene abgeprallte schon', () => {
  const g = new Game({
    players: [1, 2, 3, 4].map((id) => ({ id, name: 'P' + id, colorIndex: id - 1, team: id % 2 })),
    settings: { mode: 'teams', winType: 'kills', kills: 5, minutes: 5 },
    broadcast() {}, onEnd() {}, rng: mulberry32(2),
  });
  g.bullets.push({ id: 1, owner: 3, team: 1, x: 5, y: 5, vx: 1, vy: 0, bounces: 0 });
  g.bullets.push({ id: 2, owner: 1, team: 1, x: 5, y: 5, vx: 1, vy: 0, bounces: 1 });
  g.bullets.push({ id: 3, owner: 2, team: 0, x: 5, y: 5, vx: 1, vy: 0, bounces: 0 });
  const v = buildView(g, 1);
  assert.deepStrictEqual(v.bullets.map((b) => b.dangerous), [false, true, true]);
  assert.strictEqual(v.allies.length, 1);
  assert.strictEqual(v.enemies.length, 2);
});

test('Merkmale: Länge, endlich, eindeutige Namen, deterministisch, grob in [-1,1]', () => {
  const g = makeGame(5);
  g.bullets.push({ id: 9, owner: 2, team: null, x: 300, y: 300, vx: 460, vy: 0, bounces: 0 });
  g.powerups.push({ id: 1, x: 500, y: 500, type: 'speed' });
  const v = buildView(g, 1);
  const a = extractFeatures(v);
  const b = extractFeatures(v);
  assert.strictEqual(a.length, FEATURE_NAMES.length);
  assert.strictEqual(new Set(FEATURE_NAMES).size, FEATURE_NAMES.length);
  assert.ok([...a].every((x) => Number.isFinite(x) && x >= -1.0001 && x <= 1.0001));
  assert.deepStrictEqual(a, b);
});

test('Sichtlinie: Wand blockiert, freie Strecke nicht', () => {
  const walls = [{ x: 400, y: 0, w: 50, h: 900 }];
  assert.strictEqual(hasLineOfSight(walls, 100, 100, 800, 100), false);
  assert.strictEqual(hasLineOfSight(walls, 100, 100, 300, 500), true);
  assert.strictEqual(hasLineOfSight([], 100, 100, 1500, 800), true);
});

test('findPath: Spawn 0 nach Spawn 1 über freie Zellen', () => {
  const map = generateMap(mulberry32(3));
  const path = findPath(map.grid, map.spawns[0], map.spawns[1]);
  assert.ok(path && path.length > 1);
  for (const p of path) assert.strictEqual(map.grid[Math.floor(p.y / C.CELL)][Math.floor(p.x / C.CELL)], 0);
  for (let i = 1; i < path.length; i++) {
    assert.strictEqual(Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y), C.CELL);
  }
  const wallCell = map.grid.flatMap((row, y) => row.map((c, x) => (c ? { x: x * 50 + 25, y: y * 50 + 25 } : null))).find(Boolean);
  assert.strictEqual(findPath(map.grid, map.spawns[0], wallCell), null);
});

test('BotController entscheidet alle 6 Ticks und setzt die Bits', () => {
  const g = makeGame();
  const policy = { name: 'const', decide: () => ({ action: 7 }) };
  g.addController(new BotController({ tankId: 1, policy }));
  const calls = [];
  const orig = g.setInput.bind(g);
  g.setInput = (id, bits) => { calls.push(g.tickCount); orig(id, bits); };
  for (let i = 0; i < 18; i++) g.step(1 / 60);
  assert.deepStrictEqual(calls, [1, 7, 13]);
  assert.strictEqual(g.tanks.get(1).input, actionToBits(7));
});

test('BotController: toter Panzer bekommt Eingabe 0 und keine Entscheidung', () => {
  const g = makeGame();
  let decided = 0;
  g.addController(new BotController({ tankId: 1, policy: { decide: () => { decided++; return { action: 7 }; } } }));
  g.tanks.get(1).alive = false;
  g.tanks.get(1).input = 5;
  g.step(1 / 60);
  assert.strictEqual(g.tanks.get(1).input, 0);
  assert.strictEqual(decided, 0);
});

test('Merkmale: Zielt-auf-mich, Gegnerschild, eigene Minen, Power-up-Typen aus Konstanten', () => {
  const g = makeGame(5);
  g.walls.length = 0;
  const me = g.tanks.get(1);
  const en = g.tanks.get(2);
  Object.assign(me, { x: 400, y: 450, angle: 0, mines: 3 });
  Object.assign(en, { x: 800, y: 450, angle: Math.PI, shieldUntil: g.time + 5 });
  const f = extractFeatures(buildView(g, 1));
  const at = (name) => f[FEATURE_NAMES.indexOf(name)];
  assert.ok(Math.abs(at('enemy0_aiming') - 1) < 1e-6);
  assert.strictEqual(at('enemy0_shield'), 1);
  assert.strictEqual(at('self_mines'), 1);
  assert.strictEqual(FEATURE_NAMES.filter((n) => n.startsWith('powerup_is_')).length, C.POWERUP_TYPES.length);
});

test('Merkmale: vorherige Tasten (prev_*) aus den Eingabe-Bits, normalisiert wie eine Aktion', () => {
  const g = makeGame(5);
  const v = buildView(g, 1);
  const at = (f, name) => f[FEATURE_NAMES.indexOf(name)];
  const prevNames = ['prev_left', 'prev_right', 'prev_forward', 'prev_back', 'prev_fire'];
  assert.deepStrictEqual(FEATURE_NAMES.slice(-5), prevNames);
  const none = extractFeatures(v);
  assert.deepStrictEqual(prevNames.map((n) => at(none, n)), [0, 0, 0, 0, 0]);
  const f = extractFeatures(v, C.KEY_RIGHT | C.KEY_UP | C.KEY_FIRE);
  assert.deepStrictEqual(prevNames.map((n) => at(f, n)), [0, 1, 1, 0, 1]);
  // Links+Rechts gleichzeitig heben sich auf (wie bitsToAction); die übrigen Merkmale bleiben gleich
  const both = extractFeatures(v, C.KEY_LEFT | C.KEY_RIGHT | C.KEY_DOWN);
  assert.deepStrictEqual(prevNames.map((n) => at(both, n)), [0, 0, 0, 1, 0]);
  assert.deepStrictEqual([...f].slice(0, -5), [...none].slice(0, -5));
});

test('BotController: Policy sieht die eigene vorherige Aktion als prev_*-Merkmale', () => {
  const g = makeGame(3);
  const seen = [];
  const actions = [15, 2, 0]; // rechts+vor+Feuer, dann vor, dann nichts
  let i = 0;
  const policy = {
    decide: (view, features) => {
      seen.push(['prev_left', 'prev_right', 'prev_forward', 'prev_back', 'prev_fire'].map((n) => features[FEATURE_NAMES.indexOf(n)]));
      return { action: actions[Math.min(i++, actions.length - 1)] };
    },
  };
  g.addController(new BotController({ tankId: 1, policy }));
  for (let t = 0; t < 18; t++) g.step(1 / 60);
  assert.ok(seen.length >= 3);
  assert.deepStrictEqual(seen[0], [0, 0, 0, 0, 0]);
  assert.deepStrictEqual(seen[1], [0, 1, 1, 0, 1]);
  assert.deepStrictEqual(seen[2], [0, 0, 1, 0, 0]);
});
