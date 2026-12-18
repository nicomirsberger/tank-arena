const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Game } = require('../../server/game');
const { kill } = require('../../server/game/bullets');
const { Recorder } = require('../../server/recording/Recorder');
const { bitsToAction } = require('../../server/bots/actions');
const { mulberry32 } = require('../../server/util/rng');
const C = require('../../server/constants');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rec-test-'));
const settings = { mode: 'ffa', winType: 'kills', kills: 10, minutes: 5 };

function setup(dir, opts = {}) {
  const players = [
    { id: 1, name: 'A', colorIndex: 0, team: null },
    { id: 2, name: 'B', colorIndex: 1, team: null },
  ];
  const results = [];
  const game = new Game({ players, settings, broadcast() {}, onEnd: (r) => results.push(r), rng: mulberry32(3) });
  const rec = new Recorder({ dir, game, players, settings, ...opts }).start();
  return { game, rec, results };
}
const lines = (rec) => fs.readFileSync(rec.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('Header zuerst, Result zuletzt, Samples ~ Ticks/6 je Panzer, feat-Länge und action passen', async () => {
  const dir = tmp();
  const { game, rec } = setup(dir);
  const TICKS = 300;
  game.setInput(1, C.KEY_FIRE);
  game.step(1 / 60);
  game.setInput(1, C.KEY_UP | C.KEY_LEFT);
  for (let i = 1; i < TICKS; i++) game.step(1 / 60);
  game.finish('time');
  await rec.done;
  const all = lines(rec);
  assert.strictEqual(all[0].type, 'header');
  assert.strictEqual(all[all.length - 1].type, 'result');
  const h = all[0];
  assert.strictEqual(h.version, 1);
  assert.strictEqual(h.consts.sampleEvery, 6);
  assert.strictEqual(h.map.grid.length, C.ROWS);
  assert.deepStrictEqual(h.players.map((p) => p.id), [1, 2]);
  assert.match(path.basename(rec.file), /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_ffa\.jsonl$/);
  const samples = all.filter((l) => l.type === 'sample');
  for (const id of [1, 2]) {
    const n = samples.filter((s) => s.tank === id).length;
    assert.ok(Math.abs(n - TICKS / 6) <= 1, `tank ${id}: ${n}`);
  }
  for (const s of samples) {
    assert.strictEqual(s.feat.length, h.featureNames.length);
    assert.strictEqual(s.action, bitsToAction(s.keys));
  }
  assert.ok(samples.some((s) => s.keys !== 0 && s.tank === 1));
  const snap = all.find((l) => l.type === 'snap');
  assert.strictEqual(snap.tanks.length, 2);
  assert.ok(all.some((l) => l.type === 'event' && l.name === 'shot'));
  assert.ok(snap.tanks.every((k) => 'team' in k && k.kind === 'human'));
});

test('Abschuss erzeugt Event mit Killer und Opfer', async () => {
  const { game, rec } = setup(tmp());
  for (let i = 0; i < 10; i++) game.step(1 / 60);
  kill(game, game.tanks.get(2), game.tanks.get(1));
  game.step(1 / 60);
  await rec.stop();
  const ev = lines(rec).find((l) => l.type === 'event' && l.name === 'kill');
  assert.strictEqual(ev.data.killer, 1);
  assert.strictEqual(ev.data.victim, 2);
});

test('stop() ohne Ergebnis hinterlässt gültiges JSONL ohne result', async () => {
  const { game, rec } = setup(tmp());
  for (let i = 0; i < 60; i++) game.step(1 / 60);
  await rec.stop();
  await rec.stop(); // idempotent
  const all = lines(rec); // wirft, wenn eine Zeile kein JSON ist
  assert.strictEqual(all[0].type, 'header');
  assert.ok(!all.some((l) => l.type === 'result'));
});

test('Nicht beschreibbarer Ordner: kein Throw, Partie läuft weiter', async () => {
  const blocker = path.join(tmp(), 'datei');
  fs.writeFileSync(blocker, 'x');
  const warn = console.warn;
  const warnings = [];
  console.warn = (...a) => warnings.push(a);
  try {
    const { game, rec } = setup(path.join(blocker, 'unter'));
    for (let i = 0; i < 30; i++) game.step(1 / 60);
    await rec.stop({ type: 'x' });
    assert.strictEqual(warnings.length, 1);
    assert.strictEqual(game.tickCount, 30);
  } finally {
    console.warn = warn;
  }
});

test('Schnapschuss speichert Restzeiten in Sekunden (0 wenn abgelaufen)', async () => {
  const { game, rec } = setup(tmp());
  game.tanks.get(1).shieldUntil = game.time + 2.5;
  game.tanks.get(1).rapidUntil = game.time - 5;
  for (let i = 0; i < 6; i++) game.step(1 / 60);
  await rec.stop();
  const snap = lines(rec).find((l) => l.type === 'snap');
  const t1 = snap.tanks.find((k) => k.id === 1);
  assert.ok(t1.shield > 2.3 && t1.shield < 2.5);
  assert.strictEqual(t1.rapid, 0);
});

test('Überleben: Wellen-Bot-Ids liegen über allen vorhandenen Panzer-Ids', () => {
  const game = new Game({
    players: [{ id: 1500, name: 'H', colorIndex: 0, team: null }],
    settings: { mode: 'survival', winType: 'kills', kills: 10, minutes: 5 },
    broadcast() {}, onEnd() {}, rng: mulberry32(7),
    botFactory: (g, tank) => ({ tankId: tank.id, tick() {} }),
  });
  const ids = [...game.tanks.values()].filter((t) => t.kind === 'bot').map((t) => t.id);
  assert.ok(ids.length > 0 && ids.every((id) => id > 1500));
});

test('Überleben: Snapshot trägt Team 0 für Menschen und 1 für Wellen-Bots; snap -> buildView passt zur Live-Sicht', async () => {
  const { buildView } = require('../../server/bots/view');
  const { extractFeatures } = require('../../server/bots/features');
  const players = [{ id: 1, name: 'H', colorIndex: 0, team: null }];
  const st = { mode: 'survival', winType: 'kills', kills: 10, minutes: 5 };
  const game = new Game({
    players, settings: st, broadcast() {}, onEnd() {}, rng: mulberry32(7),
    botFactory: (g, tank) => ({ tankId: tank.id, tick() {} }),
  });
  const rec = new Recorder({ dir: tmp(), game, players, settings: st }).start();
  game.tanks.get(1).shieldUntil = 3;
  game.setInput(1, C.KEY_FIRE);
  for (let i = 0; i < 6; i++) game.step(1 / 60); // Tick 6 = Abtast-Tick, Live-Zustand == Snapshot
  await rec.stop();
  const snaps = lines(rec).filter((l) => l.type === 'snap');
  const snap = snaps[snaps.length - 1];
  for (const k of snap.tanks) assert.strictEqual(k.team, k.kind === 'bot' ? 1 : 0);
  assert.ok(snap.tanks.some((k) => k.kind === 'bot' && k.level === 'rookie'));
  assert.ok(game.bullets.length > 0 && snap.bullets.every((b) => b.team === 0));
  // Spielobjekt aus dem Snapshot nachbauen und Merkmale vergleichen
  const fake = {
    time: snap.t, map: game.map, walls: game.walls, bullets: snap.bullets.map((b) => ({ ...b, team: b.team })),
    powerups: snap.powerups, mines: snap.mines.map((m) => ({ ...m, born: snap.t })),
    tanks: new Map(snap.tanks.map((k) => [k.id, {
      ...k, connected: true, input: 0,
      protectedUntil: snap.t + k.protected, shieldUntil: snap.t + k.shield, rapidUntil: snap.t + k.rapid,
      speedUntil: snap.t + k.speed, ricochetUntil: snap.t + k.ricochet, cloakUntil: snap.t + k.cloak,
      revealedUntil: snap.t + k.revealed,
    }])),
  };
  for (const k of snap.tanks.filter((t) => t.alive)) {
    const live = extractFeatures(buildView(game, k.id));
    const rebuilt = extractFeatures(buildView(fake, k.id));
    live.forEach((v, i) => assert.ok(Math.abs(v - rebuilt[i]) < 0.02, `tank ${k.id} feat ${i}: ${v} vs ${rebuilt[i]}`));
  }
});
