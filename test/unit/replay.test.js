/**
 * Replay-API: Liste der Aufnahmen und Auslieferung einzelner JSONL-Dateien (Task D1).
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createServer } = require('../../server');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fixture_recording.jsonl');

const created = [];
function tmpDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  created.push(dir);
  return dir;
}
after(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** GET mit unverändertem Pfad (kein Normalisieren von ../ durch den Client). */
function get(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function withServer(opts, fn) {
  const srv = await createServer({ port: 0, host: '127.0.0.1', ...opts });
  try {
    await fn(srv.port);
  } finally {
    await srv.close();
  }
}

test('Replay-API: Liste enthält Aufnahmen beider Quellen mit Modus, Namen und Dauer', async () => {
  const rec = tmpDir('rec-');
  const rep = tmpDir('rep-');
  fs.copyFileSync(FIXTURE, path.join(rec, 'fixture.jsonl'));
  const header = JSON.parse(fs.readFileSync(FIXTURE, 'utf8').split('\n')[0]);
  header.startedAt = '2027-01-01T10:00:00.000Z'; // neuer als die Fixture -> steht vorne
  fs.writeFileSync(path.join(rep, 'rookie_vs_soldier_1.jsonl'), JSON.stringify(header) + '\n'
    + JSON.stringify({ type: 'snap', t: 4.5, tick: 270, tanks: [], bullets: [], powerups: [], mines: [] }) + '\n');
  fs.writeFileSync(path.join(rep, 'notiz.txt'), 'kein Replay');
  await withServer({ recordDir: rec, replayDir: rep }, async (port) => {
    const res = await get(port, '/api/recordings');
    assert.strictEqual(res.status, 200);
    assert.match(res.type, /application\/json/);
    const list = JSON.parse(res.body);
    assert.strictEqual(list.length, 2);
    assert.deepStrictEqual(list.map((e) => e.source), ['replays', 'recordings']); // neueste zuerst
    const fx = list[1];
    assert.strictEqual(fx.file, 'fixture.jsonl');
    assert.strictEqual(fx.mode, 'ffa');
    assert.strictEqual(fx.startedAt, '2026-12-18T12:47:27.488Z');
    assert.deepStrictEqual(fx.players, ['Bot Rookie 1', 'Bot Soldat 2']);
    assert.strictEqual(fx.durationS, 20);
    assert.strictEqual(list[0].durationS, 4.5); // ohne Ergebniszeile: Zeit des letzten Snapshots
  });
});

test('Replay-API: fehlende oder leere Ordner ergeben eine leere Liste', async () => {
  const empty = tmpDir('leer-');
  await withServer({ recordDir: path.join(empty, 'gibtsnicht'), replayDir: empty }, async (port) => {
    const res = await get(port, '/api/recordings');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(JSON.parse(res.body), []);
  });
  await withServer({ recordDir: null, replayDir: null }, async (port) => {
    assert.deepStrictEqual(JSON.parse((await get(port, '/api/recordings')).body), []);
  });
});

test('Replay-API: Datei wird als NDJSON geliefert; ungültige Pfade 400, unbekannte Dateien 404', async () => {
  const rec = tmpDir('rec-');
  const rep = tmpDir('rep-');
  fs.copyFileSync(FIXTURE, path.join(rec, 'fixture.jsonl'));
  fs.writeFileSync(path.join(rec, 'x.txt'), 'geheim');
  await withServer({ recordDir: rec, replayDir: rep }, async (port) => {
    const ok = await get(port, '/api/recordings/recordings/fixture.jsonl');
    assert.strictEqual(ok.status, 200);
    assert.match(ok.type, /application\/x-ndjson/);
    assert.strictEqual(ok.body, fs.readFileSync(FIXTURE, 'utf8'));

    for (const bad of [
      '/api/recordings/recordings/../package.json',
      '/api/recordings/recordings/%2e%2e%2fpackage.json',
      '/api/recordings/recordings/..%2f..%2fpackage.json',
      '/api/recordings/recordings/x.txt',
      '/api/recordings/fremd/fixture.jsonl',
      '/api/recordings/recordings/',
      '/api/recordings/recordings/a/b.jsonl',
      '/api/recordings/recordings/%zz.jsonl',
    ]) {
      const res = await get(port, bad);
      assert.strictEqual(res.status, 400, bad);
      assert.ok(!res.body.includes('tank-arena'), `${bad}: Dateiinhalt außerhalb der Replay-Ordner geliefert`);
    }
    assert.strictEqual((await get(port, '/api/recordings/replays/fixture.jsonl')).status, 404);
    assert.strictEqual((await get(port, '/api/recordings/recordings/unbekannt.jsonl')).status, 404);
  });
});

test('Replay-Seite: /replay liefert replay.html, Lobby verlinkt sie', async () => {
  await withServer({ recordDir: null, replayDir: null }, async (port) => {
    const res = await get(port, '/replay');
    assert.strictEqual(res.status, 200);
    assert.match(res.body, /replay\.js/);
    const index = await get(port, '/');
    assert.match(index.body, /href="\/replay"[^>]*>Replays ansehen</);
    const meta = await get(port, '/api/replay-meta');
    assert.strictEqual(meta.status, 200);
    const m = JSON.parse(meta.body);
    assert.strictEqual(m.arena.w, 1600);
    assert.ok(Array.isArray(m.colors) && m.colors.length >= 8);
    assert.strictEqual(m.consts.tankRadius, 19);
  });
});

test('Replay-API: Symlinks werden weder gelistet noch ausgeliefert (404)', async () => {
  const rec = tmpDir('rec-');
  const outside = tmpDir('draussen-');
  const secret = path.join(outside, 'geheim.jsonl');
  fs.copyFileSync(FIXTURE, secret);
  fs.symlinkSync(secret, path.join(rec, 'link.jsonl'));
  await withServer({ recordDir: rec, replayDir: null }, async (port) => {
    assert.deepStrictEqual(JSON.parse((await get(port, '/api/recordings')).body), []);
    const res = await get(port, '/api/recordings/recordings/link.jsonl');
    assert.strictEqual(res.status, 404);
    assert.ok(!res.body.includes('"header"'));
  });
});

test('Replay-API: Liste wird je Datei (Pfad, mtime, Größe) zwischengespeichert', async () => {
  const rec = tmpDir('rec-');
  fs.copyFileSync(FIXTURE, path.join(rec, 'a.jsonl'));
  const origOpen = fs.promises.open;
  const opened = [];
  fs.promises.open = (file, ...rest) => { opened.push(String(file)); return origOpen.call(fs.promises, file, ...rest); };
  try {
    await withServer({ recordDir: rec, replayDir: null }, async (port) => {
      assert.strictEqual(JSON.parse((await get(port, '/api/recordings')).body).length, 1);
      assert.ok(opened.some((f) => f.endsWith('a.jsonl')), 'erster Aufruf liest die Datei');
      opened.length = 0;
      assert.strictEqual(JSON.parse((await get(port, '/api/recordings')).body).length, 1);
      assert.deepStrictEqual(opened, [], 'zweiter Aufruf liest keine Datei erneut');
      fs.copyFileSync(FIXTURE, path.join(rec, 'b.jsonl'));
      assert.strictEqual(JSON.parse((await get(port, '/api/recordings')).body).length, 2);
      assert.deepStrictEqual([...new Set(opened.map((f) => path.basename(f)))], ['b.jsonl'], 'nur die neue Datei wird gelesen');
    });
  } finally {
    fs.promises.open = origOpen;
  }
});
