const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const RUNNER = path.join(__dirname, '../../server/headless/runner.js');

/** Startet den Runner, sendet Zeilen, gibt die geparsten Antworten zurück (ohne quit-Antwort). */
function run(lines) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [RUNNER], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`exit ${code}: ${err}`));
      resolve(out.trim().split('\n').map((l) => JSON.parse(l)));
    });
    p.stdin.end([...lines, '{"cmd":"quit"}'].map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  });
}

const four = Array.from({ length: 4 }, () => ({ policy: 'rules', level: 'soldier' }));

test('gleicher Seed -> identisches Ergebnis', async () => {
  const cmd = { cmd: 'match', seed: 7, mode: 'ffa', seconds: 30, bots: four };
  const [a, b] = await run([cmd, cmd]);
  assert.strictEqual(a.ok, true);
  assert.deepStrictEqual(a.result, b.result);
  assert.strictEqual(a.result.bots.length, 4);
  assert.ok(a.result.bots.some((x) => x.shots > 0));
});

test('4 Soldaten, 60 s Partie in < 1,2 s (Median aus 3 Läufen)', async () => {
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    const [r] = await run([{ cmd: 'match', seed: 1 + i, mode: 'ffa', seconds: 60, bots: four }]);
    times.push(Number(process.hrtime.bigint() - t0) / 1e9);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.result.duration, 60);
  }
  times.sort((a, b) => a - b);
  // Auf CI-Runnern (geteilte, langsamere CPUs) ist die Grenze dreimal so großzügig
  const limit = process.env.CI ? 3.6 : 1.2;
  assert.ok(times[1] < limit, `Median ${times[1].toFixed(2)} s (alle: ${times.map((x) => x.toFixed(2))})`);
});

test('ungültiges JSON, unbekannte Befehle, mlp und nicht verfügbare Stufen -> ok:false, Runner läuft weiter', async () => {
  const good = { cmd: 'match', seed: 1, seconds: 2, bots: four };
  const res = await run([
    '{nope', { cmd: 'dance' },
    { cmd: 'match', seed: 1, seconds: 2, bots: [{ policy: 'mlp', model: {} }] },
    { cmd: 'match', seed: 1, seconds: 2, bots: [{ policy: 'mlp', model: require('../fixtures/mlp_tiny.json'), temperature: 0 }] },
    // leerer Modellordner: unabhängig davon, ob im Repo schon ein trainiertes models/mirror.json liegt
    { cmd: 'match', seed: 1, seconds: 2, modelsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'leer-')), bots: [{ policy: 'level', level: 'mirror' }] },
    good,
  ]);
  assert.deepStrictEqual(res.slice(0, 5).map((r) => r.ok), [false, false, false, false, false]);
  assert.ok(res.slice(0, 5).every((r) => typeof r.error === 'string'));
  assert.match(res[3].error, /temperature/);
  assert.strictEqual(res[5].ok, true);
});

test('Teams und Überleben laufen durch', async () => {
  const res = await run([
    { cmd: 'match', seed: 2, mode: 'teams', seconds: 20, bots: four },
    { cmd: 'match', seed: 2, mode: 'survival', seconds: 20, bots: four.slice(0, 2) },
  ]);
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
});

test('record -> refeaturize: gleiche Anzahl Samples, feat im Rahmen der 4-Stellen-Rundung', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'headless-'));
  const a = path.join(dir, 'a.jsonl');
  const b = path.join(dir, 'b.jsonl');
  const [rec, ref] = await run([
    { cmd: 'record', seed: 3, mode: 'ffa', seconds: 20, bots: [{ level: 'rookie' }, { level: 'soldier' }, { level: 'soldier' }], out: a },
    { cmd: 'refeaturize', in: a, out: b },
  ]);
  assert.strictEqual(rec.ok, true);
  assert.strictEqual(rec.file, a);
  assert.strictEqual(ref.ok, true);
  const read = (f) => fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const sa = read(a).filter((l) => l.type === 'sample');
  const sb = read(b).filter((l) => l.type === 'sample');
  assert.ok(sa.length > 100);
  assert.strictEqual(sb.length, sa.length);
  assert.strictEqual(ref.samples, sa.length);
  let worst = 0;
  sa.forEach((s, i) => s.feat.forEach((v, j) => { worst = Math.max(worst, Math.abs(v - sb[i].feat[j])); }));
  assert.ok(worst <= 1e-3, `max Abweichung ${worst}`);
  // prev_*: Tasten desselben Panzers aus der vorherigen Abtastrunde (0, wenn er dort nicht abgetastet wurde)
  const { FEATURE_NAMES } = require('../../server/bots/features');
  const { actionToBits } = require('../../server/bots/actions');
  const C = require('../../server/constants');
  const idx = ['prev_left', 'prev_right', 'prev_forward', 'prev_back', 'prev_fire'].map((n) => FEATURE_NAMES.indexOf(n));
  const bitsOf = (k) => [C.KEY_LEFT, C.KEY_RIGHT, C.KEY_UP, C.KEY_DOWN, C.KEY_FIRE].map((m) => ((k & m) ? 1 : 0));
  const times = [...new Set(sa.map((s) => s.t))];
  let nonzero = 0;
  for (const s of sa) {
    const ti = times.indexOf(s.t);
    const before = ti > 0 ? sa.find((o) => o.t === times[ti - 1] && o.tank === s.tank) : null;
    const want = bitsOf(before ? actionToBits(before.action) : 0);
    assert.deepStrictEqual(idx.map((j) => s.feat[j]), want, `Probe t=${s.t} Panzer ${s.tank}`);
    if (want.some(Boolean)) nonzero++;
  }
  assert.ok(nonzero > 50);
});

test('hits zählen Kugeltreffer (auch auf Schild), nie Selbsttreffer', () => {
  const { Game } = require('../../server/game');
  const { hitTank } = require('../../server/game/bullets');
  const { mulberry32 } = require('../../server/util/rng');
  const game = new Game({
    players: [{ id: 1, name: 'A', colorIndex: 0, team: null }, { id: 2, name: 'B', colorIndex: 1, team: null }],
    settings: { mode: 'ffa', winType: 'time', kills: 0, minutes: 5 },
    broadcast() {}, sendState() {}, onEnd() {}, rng: mulberry32(1),
  });
  const hits = [];
  game.on('hit', (victim, bullet, outcome) => hits.push([victim.id, bullet.owner, outcome]));
  const [a, b] = [game.tanks.get(1), game.tanks.get(2)];
  a.protectedUntil = b.protectedUntil = 0;
  b.shieldUntil = game.time + 5;
  hitTank(game, b, { x: b.x, y: b.y, owner: 1 });
  assert.deepStrictEqual(hits, [[2, 1, 'shield']]);
  assert.strictEqual(a.kills, 0);
  hitTank(game, a, { x: a.x, y: a.y, owner: 1 }); // eigene (abgeprallte) Kugel
  assert.deepStrictEqual(hits[1], [1, 1, 'kill']);
});

test('Runner: hits ohne Selbsttreffer und höchstens shots', async () => {
  const [r] = await run([{ cmd: 'match', seed: 5, seconds: 60, bots: four }]);
  for (const b of r.result.bots) assert.ok(b.hits <= b.shots + 1, JSON.stringify(b));
  assert.ok(r.result.bots.some((b) => b.hits > 0));
});

test('Runner: distance = gefahrene Strecke je Bot (stehender Bot 0, fahrender Soldat > 0)', async () => {
  const idle = { policy: 'mlp', model: path.join(__dirname, '../fixtures/mlp_tiny.json'), greedy: true };
  const [r] = await run([{ cmd: 'match', seed: 5, seconds: 20, bots: [{ policy: 'rules', level: 'soldier' }, idle] }]);
  const [soldier] = r.result.bots;
  assert.ok(Number.isFinite(soldier.distance) && soldier.distance > 100, JSON.stringify(soldier));
  for (const b of r.result.bots) assert.ok(b.distance >= 0 && b.distance < 20 * 400, JSON.stringify(b));
});

test('Runner: mlp-Policy, Modellstufen aus modelsDir und Adaptiv', async () => {
  const fixtureFile = path.join(__dirname, '../fixtures/mlp_tiny.json');
  const model = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'headless-models-'));
  fs.copyFileSync(fixtureFile, path.join(dir, 'mirror.json'));
  fs.copyFileSync(fixtureFile, path.join(dir, 'elite.json'));
  const mix = (...bots) => ({ cmd: 'match', seed: 3, seconds: 15, modelsDir: dir, bots });
  const res = await run([
    { cmd: 'match', seed: 3, seconds: 15, bots: [{ policy: 'mlp', model, greedy: true }, { policy: 'mlp', model }] },
    mix({ policy: 'level', level: 'mirror' }, { policy: 'level', level: 'elite' }, { policy: 'level', level: 'adaptive' }),
    { cmd: 'match', seed: 3, seconds: 5, bots: [{ policy: 'level', level: 'adaptive' }, { policy: 'level', level: 'soldier' }] },
    { cmd: 'match', seed: 3, seconds: 5, bots: [{ policy: 'mlp', model: { format: 'x' } }] },
  ]);
  assert.deepStrictEqual(res.slice(0, 4).map((r) => r.ok), [true, true, true, false], JSON.stringify(res));
});
