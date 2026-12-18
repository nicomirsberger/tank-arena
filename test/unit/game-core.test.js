const { test } = require('node:test');
const assert = require('node:assert');
const { Game } = require('../../server/game');
const { mulberry32 } = require('../../server/util/rng');
const { getMode } = require('../../server/game/modes');
const C = require('../../server/constants');

function makeGame(seed = 1, extra = {}) {
  return new Game({
    players: [
      { id: 1, name: 'A', colorIndex: 0, team: null },
      { id: 2, name: 'B', colorIndex: 1, team: null },
    ],
    settings: { mode: 'ffa', winType: 'kills', kills: 5, minutes: 5 },
    broadcast() {},
    onEnd() {},
    rng: mulberry32(seed),
    ...extra,
  });
}

test('mulberry32 ist deterministisch und liegt in [0,1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 5; i++) {
    const x = a();
    assert.strictEqual(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test('step ohne Timer: 600 Schritte = 10 s', () => {
  const g = makeGame();
  for (let i = 0; i < 600; i++) g.step(1 / 60);
  assert.ok(Math.abs(g.time - 10) < 1e-6);
  assert.strictEqual(g.timer, null);
});

test('gleicher Seed => gleiche Panzerpositionen', () => {
  const run = () => {
    const g = makeGame(7);
    for (const t of g.tanks.values()) t.input = C.KEY_UP | C.KEY_RIGHT;
    for (let i = 0; i < 300; i++) g.step(1 / 60);
    return [...g.tanks.values()].map((t) => [t.x, t.y, t.angle]);
  };
  assert.deepStrictEqual(run(), run());
});

test('Controller läuft einmal pro Schritt vor dem Tick-Zähler', () => {
  const g = makeGame();
  const seen = [];
  g.addController({ tick(game) { seen.push(game.tickCount); } });
  for (let i = 0; i < 4; i++) g.step(1 / 60);
  assert.deepStrictEqual(seen, [0, 1, 2, 3]);
});

test('kill-Ereignis und tick-Ereignis werden ausgelöst', () => {
  const g = makeGame();
  const kills = [];
  let ticks = 0;
  g.on('kill', (victim, killer) => kills.push([victim.id, killer.id]));
  g.on('tick', () => ticks++);
  const s = g.tanks.get(1);
  const v = g.tanks.get(2);
  g.bullets = [];
  Object.assign(s, { x: 300, y: 300, angle: 0, protectedUntil: 0 });
  Object.assign(v, { x: 400, y: 300, protectedUntil: 0, shieldUntil: 0 });
  g.walls = [];
  s.input = C.KEY_FIRE;
  for (let i = 0; i < 60 && !kills.length; i++) g.step(1 / 60);
  assert.deepStrictEqual(kills, [[2, 1]]);
  assert.strictEqual(s.kills, 1);
  assert.ok(ticks > 0);
});

test('getMode liefert Mindestspielerzahlen', () => {
  assert.strictEqual(getMode('ffa').minPlayers, 2);
  assert.strictEqual(getMode('teams').minPlayers, 4);
});

test('sendState-Hook bekommt eine Builder-Funktion', () => {
  const calls = [];
  const g = makeGame(1, { sendState: (build) => calls.push(build(5)) });
  g.step(1 / 60);
  g.step(1 / 60);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].t, 's');
});

test('Fehler in einer Bot-Policy beendet die Partie nicht: einmal Warnung, danach Soldat', () => {
  const { BotController } = require('../../server/bots/BotController');
  const g = makeGame();
  g.walls = [];
  let calls = 0;
  const broken = { name: 'kaputt', decide() { calls++; throw new Error('Testfehler'); } };
  const c = new BotController({ tankId: 2, policy: broken, decideEvery: 1 });
  g.addController(c);
  const warns = [];
  const orig = console.warn;
  console.warn = (m) => warns.push(String(m));
  try {
    for (let i = 0; i < 120; i++) g.step(1 / 60);
  } finally { console.warn = orig; }
  assert.strictEqual(calls, 1);
  assert.strictEqual(warns.length, 1);
  assert.match(warns[0], /Bot 2.*Soldat/);
  assert.strictEqual(c.policy.name, 'rules');
  assert.ok(c.last, 'Soldat entscheidet weiter');
  assert.ok(g.time > 1.9);
});

test('Auch ein Controller ohne Policy-Ersatz bricht die Partie nicht ab (Eingabe 0)', () => {
  const g = makeGame();
  const warns = [];
  const orig = console.warn;
  console.warn = (m) => warns.push(String(m));
  g.addController({ tankId: 1, tick() { throw new Error('kaputt'); } });
  g.setInput(1, C.KEY_UP);
  try {
    for (let i = 0; i < 10; i++) g.step(1 / 60);
  } finally { console.warn = orig; }
  assert.strictEqual(warns.length, 1);
  assert.strictEqual(g.tanks.get(1).input, 0);
});
