/**
 * Automatischer Test mit simulierten WebSocket-Clients (Bots).
 * Start: `npm test`
 *
 * Geprüft werden: Karte, Lobby (Namen, Farben, Host, Einstellungen, Teams),
 * Start, Schüsse, Abprallen, Treffer, Respawn, Spawnschutz, Power-ups,
 * Friendly Fire, Verbindungsabbruch, Spielende (Abschüsse & Zeit),
 * Nachzügler während der Partie und die Last mit 8 Spielern.
 */
'use strict';
const assert = require('assert');
const WebSocket = require('ws');
const { createServer } = require('../server/index');
const { generateMap, isFullyConnected, SPAWNS } = require('../server/map');
const C = require('../server/constants');

// ------------------------------------------------------------------ Bot

class Bot {
  constructor(port, name) {
    this.name = name;
    this.port = port;
    this.msgs = [];
    this.waiters = [];
    this.id = null;
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${this.port}`);
      this.ws.on('message', (data) => {
        const msg = JSON.parse(data);
        msg._at = Date.now();
        this.msgs.push(msg);
        if (msg.t === 'lobby') this.lobby = msg;
        if (msg.t === 's') this.state = msg;
        if (msg.t === 'joined') this.id = msg.id;
        for (const w of [...this.waiters]) {
          if (w.pred(msg)) {
            this.waiters.splice(this.waiters.indexOf(w), 1);
            clearTimeout(w.timer);
            w.resolve(msg);
          }
        }
      });
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
    });
  }

  /** Wartet auf die nächste (zukünftige) Nachricht, die pred erfüllt. */
  wait(pred, timeout = 4000, label = '') {
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        reject(new Error(`${this.name}: Zeitüberschreitung beim Warten auf ${label || pred.toString()}`));
      }, timeout);
      this.waiters.push(w);
    });
  }

  /** Sucht schon empfangene Nachrichten (ab Index) oder wartet. */
  find(pred, since = 0, timeout = 4000, label = '') {
    for (let i = since; i < this.msgs.length; i++) if (pred(this.msgs[i])) return Promise.resolve(this.msgs[i]);
    return this.wait(pred, timeout, label);
  }

  waitEvent(name, pred = () => true, timeout = 4000) {
    let found = null;
    return this.wait((m) => {
      if (m.t !== 's') return false;
      found = m.ev.find((e) => e[0] === name && pred(e));
      return !!found;
    }, timeout, `Ereignis ${name}`).then(() => found);
  }

  send(obj) { this.ws.send(JSON.stringify(obj)); }

  async join(name = this.name) {
    const p = this.wait((m) => m.t === 'joined' || m.t === 'joinError', 3000, 'join');
    this.send({ t: 'join', name });
    return p;
  }

  input(k) { this.send({ t: 'input', k }); }

  close() {
    return new Promise((resolve) => {
      if (this.ws.readyState === WebSocket.CLOSED) return resolve();
      this.ws.once('close', resolve);
      this.ws.close();
    });
  }
}

const RECORD_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tank-rec-'));
const EMPTY_MODELS_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tank-models-leer-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIRE = C.KEY_FIRE;

async function setup(n, names) {
  // Leerer Modellordner: Tests erwarten nicht trainierte Stufen, egal was in models/ liegt
  const srv = await createServer({ port: 0, host: '127.0.0.1', recordDir: RECORD_DIR, modelsDir: EMPTY_MODELS_DIR });
  const bots = [];
  for (let i = 0; i < n; i++) {
    const b = new Bot(srv.port, names ? names[i] : 'Bot' + (i + 1));
    await b.open();
    await b.join();
    bots.push(b);
  }
  await sleep(50);
  return { srv, bots };
}

async function teardown({ srv, bots }) {
  await Promise.all(bots.map((b) => b.close()));
  await srv.close();
}

/** Startet eine Partie und wartet, bis alle Bots die Startnachricht haben. */
async function startGame(env, settings) {
  const [host] = env.bots;
  if (settings) {
    host.send({ t: 'settings', ...host.lobby.settings, ...settings });
    await host.wait((m) => m.t === 'lobby', 2000, 'lobby nach settings');
  }
  const starts = env.bots.map((b) => b.wait((m) => m.t === 'start', 3000, 'start'));
  host.send({ t: 'start' });
  const msgs = await Promise.all(starts);
  await host.wait((m) => m.t === 's', 2000, 'erster Zustand');
  return msgs;
}

/**
 * Stellt Schütze und Ziel in die (garantiert freie) Startzone oben links,
 * Schütze schaut nach rechts auf das Ziel. Alle anderen werden weggestellt.
 */
function lineUp(game, shooterId, victimId) {
  const others = [...game.tanks.values()].filter((t) => t.id !== shooterId && t.id !== victimId);
  const parking = game.map.spawns.slice(1);
  others.forEach((t, i) => { t.x = parking[i % parking.length].x; t.y = parking[i % parking.length].y; });
  const s = game.tanks.get(shooterId);
  const v = game.tanks.get(victimId);
  game.bullets = [];
  Object.assign(s, { x: 45, y: 100, angle: 0, alive: true, lastShot: -10 });
  Object.assign(v, { x: 165, y: 100, angle: Math.PI, alive: true, protectedUntil: 0 });
  for (const t of game.tanks.values()) t.input = 0;
}

// ------------------------------------------------------------------ Tests

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('Karte: 300 zufällige Karten sind symmetrisch, zusammenhängend, Startzonen frei', async () => {
  for (let i = 0; i < 300; i++) {
    const m = generateMap();
    assert.ok(m.attempts > 0, 'Generator musste auf Notfallkarte zurückfallen');
    assert.ok(isFullyConnected(m.grid), 'Karte nicht zusammenhängend');
    for (let y = 0; y < C.ROWS; y++) {
      for (let x = 0; x < C.COLS; x++) {
        assert.strictEqual(m.grid[y][x], m.grid[y][C.COLS - 1 - x], 'nicht links/rechts symmetrisch');
        assert.strictEqual(m.grid[y][x], m.grid[C.ROWS - 1 - y][x], 'nicht oben/unten symmetrisch');
      }
    }
    for (const s of SPAWNS) {
      for (const w of m.walls) {
        const cx = Math.max(w.x, Math.min(s.x, w.x + w.w));
        const cy = Math.max(w.y, Math.min(s.y, w.y + w.h));
        assert.ok(Math.hypot(cx - s.x, cy - s.y) > C.TANK_RADIUS * 2, 'Wand zu nah am Startpunkt');
      }
    }
  }
});

test('Netzwerk: richtige WLAN-Adresse wird angezeigt (nicht VPN/Docker/169.254)', async () => {
  const os = require('os');
  const { lanAddresses } = require('../server/index');
  const orig = os.networkInterfaces;
  const v4 = (address) => ({ family: 'IPv4', address, internal: false });
  const cases = [
    // [Schnittstellen, erwartete erste Adresse]
    [{ lo0: [{ family: 'IPv4', address: '127.0.0.1', internal: true }], utun3: [v4('10.8.0.5')], en0: [v4('192.168.178.23')] }, '192.168.178.23'],
    [{ bridge100: [v4('192.168.2.1')], en0: [v4('192.168.1.40')] }, '192.168.1.40'],
    [{ en0: [v4('169.254.10.2')], en1: [v4('10.0.0.12')] }, '10.0.0.12'],
    [{ docker0: [v4('172.17.0.1')], utun0: [v4('100.101.1.2')], en5: [v4('192.168.0.7')] }, '192.168.0.7'],
  ];
  try {
    for (const [ifaces, expected] of cases) {
      os.networkInterfaces = () => ifaces;
      const list = lanAddresses();
      assert.strictEqual(list[0].address, expected, JSON.stringify(list));
      assert.ok(list.every((x) => !x.address.startsWith('169.254.') && x.address !== '127.0.0.1'));
    }
  } finally {
    os.networkInterfaces = orig;
  }
});

test('Lobby: Namen, Duplikate, Farben, Host, Volle Lobby', async () => {
  const env = await setup(0);
  const { srv } = env;
  const mk = async (name) => { const b = new Bot(srv.port, name); await b.open(); env.bots.push(b); return b; };

  const a = await mk('Anna');
  const hello = await a.find((m) => m.t === 'hello');
  assert.strictEqual(hello.phase, 'lobby');
  assert.strictEqual((await a.join('')).t, 'joinError', 'leerer Name muss abgelehnt werden');
  assert.strictEqual((await a.join('Anna')).t, 'joined');
  await a.find((m) => m.t === 'lobby');
  assert.strictEqual(a.lobby.hostId, a.id, 'erster Spieler ist Host');
  assert.strictEqual(a.lobby.players[0].colorIndex, 0, 'Spieler 1 = Rot');

  const dup = await mk('x');
  const r = await dup.join('  aNNa ');
  assert.strictEqual(r.t, 'joinError', 'doppelter Name (Groß/Klein) muss abgelehnt werden');
  const long = await dup.join('Ein sehr sehr langer Name mit mehr als 16 Zeichen');
  assert.strictEqual(long.t, 'joined');
  assert.ok(long.name.length <= 16, 'Name auf 16 Zeichen gekürzt');

  for (let i = 3; i <= 8; i++) {
    const b = await mk('Spieler' + i);
    assert.strictEqual((await b.join()).t, 'joined');
  }
  const ninth = await mk('Neun');
  const full = await ninth.join();
  assert.strictEqual(full.t, 'joinError', '9. Spieler muss abgelehnt werden');
  await sleep(50);

  const colors = a.lobby.players.map((p) => p.colorIndex);
  assert.strictEqual(new Set(colors).size, 8, 'alle Farben eindeutig');

  // Farbwechsel: vergebene Farbe abgelehnt, freie Farbe nach Abgang erlaubt
  const b2 = env.bots[1];
  b2.send({ t: 'color', color: 0 });
  await b2.wait((m) => m.t === 'error', 2000, 'Farbe vergeben');
  const leaver = env.bots[7];
  const freed = a.lobby.players.find((p) => p.name === leaver.name).colorIndex;
  const mark = a.msgs.length;
  await leaver.close();
  await a.find((m) => m.t === 'lobby' && m.players.length === 7, mark);
  b2.send({ t: 'color', color: freed });
  await a.wait((m) => m.t === 'lobby' && m.players.find((p) => p.id === b2.id).colorIndex === freed, 2000, 'Farbwechsel');

  // Nicht-Host darf keine Einstellungen ändern
  b2.send({ t: 'settings', mode: 'teams', winType: 'time', kills: 5, minutes: 3 });
  b2.send({ t: 'start' });
  await sleep(150);
  assert.strictEqual(srv.room.settings.mode, 'ffa', 'Nicht-Host hat Einstellungen geändert');
  assert.strictEqual(srv.room.phase, 'lobby', 'Nicht-Host konnte starten');

  // Host verlässt Lobby -> nächster wird Host
  const mark2 = b2.msgs.length;
  await a.close();
  const l = await b2.find((m) => m.t === 'lobby' && m.players.length === 6, mark2);
  assert.strictEqual(l.hostId, l.players[0].id, 'nächster Spieler wird Host');
  assert.strictEqual(l.hostId, dup.id, 'zweiter Spieler ist neuer Host');
  await teardown(env);
});

test('Lobby: Startbedingungen und Teams gleich groß', async () => {
  const env = await setup(1);
  const [host] = env.bots;
  host.send({ t: 'start' });
  const err = await host.wait((m) => m.t === 'error');
  assert.ok(/mindestens 2/.test(err.msg));

  const more = [];
  for (let i = 2; i <= 3; i++) { const b = new Bot(env.srv.port, 'T' + i); await b.open(); await b.join(); more.push(b); }
  env.bots.push(...more);
  host.send({ t: 'settings', mode: 'teams', winType: 'kills', kills: 5, minutes: 3 });
  await host.wait((m) => m.t === 'lobby' && m.settings.mode === 'teams');
  host.send({ t: 'start' });
  const err2 = await host.wait((m) => m.t === 'error');
  assert.ok(/mindestens 4/.test(err2.msg), 'Teammodus braucht 4 Spieler');

  for (let i = 4; i <= 8; i++) { const b = new Bot(env.srv.port, 'T' + i); await b.open(); await b.join(); env.bots.push(b); }
  await sleep(100);
  for (let round = 0; round < 20; round++) {
    host.send({ t: 'shuffle' });
    const l = await host.wait((m) => m.t === 'lobby');
    const t0 = l.players.filter((p) => p.team === 0).length;
    const t1 = l.players.filter((p) => p.team === 1).length;
    assert.strictEqual(t0, 4); assert.strictEqual(t1, 4);
  }
  // Abgang in der Lobby -> Teams bleiben ausgeglichen
  await env.bots.pop().close();
  await env.bots.pop().close();
  await sleep(100);
  const l = host.lobby;
  const diff = Math.abs(l.players.filter((p) => p.team === 0).length - l.players.filter((p) => p.team === 1).length);
  assert.ok(diff <= 1, 'Teams nach Abgang unausgeglichen');
  await teardown(env);
});

test('Spiel: Start, Karte für alle gleich, ~30 Updates/s, Schuss, Treffer, Punkt, Respawn, Spawnschutz', async () => {
  const env = await setup(3, ['Anna', 'Ben', 'Clara']);
  const [a, b, c] = env.bots;
  const starts = await startGame(env, { winType: 'kills', kills: 20 });
  const grids = starts.map((s) => JSON.stringify(s.grid));
  assert.ok(grids.every((g) => g === grids[0]), 'alle Clients müssen dieselbe Karte bekommen');
  assert.deepStrictEqual(starts[0].players.map((p) => p.name).sort(), ['Anna', 'Ben', 'Clara']);
  // Farben im Spiel == Farben in der Lobby
  for (const p of starts[0].players) {
    assert.strictEqual(p.colorIndex, a.lobby.players.find((q) => q.id === p.id).colorIndex);
  }

  // Updaterate messen
  const n0 = a.msgs.filter((m) => m.t === 's').length;
  await sleep(1000);
  const rate = a.msgs.filter((m) => m.t === 's').length - n0;
  assert.ok(rate >= 26 && rate <= 34, `Updaterate ${rate}/s statt ~30/s`);

  const game = env.srv.room.game;
  // Spawnschutz am Anfang ist inzwischen vorbei? (2 s) -> warten
  await sleep(1100);
  lineUp(game, a.id, b.id);
  const shot = a.waitEvent('shot', (e) => e[1] === a.id);
  const kill = c.waitEvent('kill', (e) => e[1] === a.id && e[2] === b.id);
  const markSc = c.msgs.length;
  a.input(FIRE);
  await shot;
  await kill;
  a.input(0);
  const sc = await c.find((m) => m.t === 'sc' && m.p.find((p) => p[0] === a.id)[1] === 1, markSc, 2000, 'Punktestand');
  assert.strictEqual(sc.p.find((p) => p[0] === b.id)[2], 1, 'Tod wird gezählt');

  // Opfer ist tot, Respawn nach ~3 s mit Spawnschutz
  const tDead = Date.now();
  const deadState = await b.wait((m) => m.t === 's' && m.p.find((p) => p[0] === b.id)[4] === 0, 1000, 'tot');
  assert.ok(deadState.p.find((p) => p[0] === b.id)[5] > 2, 'Respawn-Countdown');
  const spawn = await b.waitEvent('spawn', (e) => e[1] === b.id, 4500);
  const respawnDelay = (Date.now() - tDead) / 1000;
  assert.ok(respawnDelay > 2.5 && respawnDelay < 3.6, `Respawn nach ${respawnDelay}s`);
  const st = await b.wait((m) => m.t === 's');
  const me = st.p.find((p) => p[0] === b.id);
  assert.ok(me[4] & 1, 'lebt wieder');
  assert.ok(me[4] & 2, 'Spawnschutz aktiv');
  // Startpunkt weit weg von anderen Panzern
  for (const o of st.p) {
    if (o[0] !== b.id) assert.ok(Math.hypot(o[1] - spawn[2], o[2] - spawn[3]) > 150, 'Respawn zu nah an anderem Panzer');
  }
  // Treffer während Spawnschutz -> abgewehrt
  lineUp(game, a.id, b.id);
  game.tanks.get(b.id).protectedUntil = game.time + 2;
  const deflect = a.waitEvent('deflect', (e) => e[1] === b.id);
  a.input(FIRE);
  await deflect;
  a.input(0);
  assert.ok(game.tanks.get(b.id).alive, 'Spawnschutz muss Treffer abwehren');
  await sleep(2200);
  const st2 = await b.wait((m) => m.t === 's');
  assert.strictEqual(st2.p.find((p) => p[0] === b.id)[4] & 2, 0, 'Spawnschutz endet nach 2 s');
  await teardown(env);
});

test('Spiel: Bewegung per Tasten, Kugel-Limit 3, Abprallen, Lebensdauer', async () => {
  const env = await setup(2);
  const [a, b] = env.bots;
  await startGame(env, { winType: 'kills', kills: 20 });
  const game = env.srv.room.game;
  const tank = game.tanks.get(a.id);
  const other = game.tanks.get(b.id);
  Object.assign(other, { x: 1500, y: 800 });
  Object.assign(tank, { x: 100, y: 100, angle: 0 });
  // Vorwärts fahren
  a.input(C.KEY_UP);
  await sleep(300);
  a.input(0);
  assert.ok(tank.x > 130, `Panzer fährt nicht vorwärts (x=${tank.x})`);
  // Drehen
  const ang = tank.angle;
  a.input(C.KEY_RIGHT);
  await sleep(200);
  a.input(0);
  assert.ok(tank.angle > ang + 0.3, 'Panzer dreht nicht');

  // Dauerfeuer: nie mehr als 3 eigene Kugeln (Hindernisse kurz entfernt,
  // damit die Kugeln lange genug fliegen; der Arenarand bleibt zum Abprallen)
  const savedWalls = game.walls;
  game.walls = [];
  Object.assign(tank, { x: 100, y: 450, angle: 0.6 });
  let maxOwn = 0;
  const bounce = a.waitEvent('bounce', () => true, 3000);
  a.input(FIRE);
  for (let i = 0; i < 30; i++) {
    await sleep(50);
    maxOwn = Math.max(maxOwn, game.bullets.filter((x) => x.owner === a.id).length);
    tank.protectedUntil = game.time + 1; // Selbsttreffer nach Abprall ignorieren
  }
  a.input(0);
  assert.strictEqual(maxOwn, 3, `max. Kugeln gleichzeitig: ${maxOwn}`);
  await bounce;
  game.walls = savedWalls;
  // Alle Kugeln verschwinden spätestens nach Lebensdauer
  tank.protectedUntil = game.time + 10; // abgeprallte eigene Kugeln würden sonst treffen
  await sleep(C.BULLET_LIFETIME * 1000 + 300);
  assert.strictEqual(game.bullets.length, 0, 'Kugeln verschwinden nicht');
  // Jede Kugel prallt höchstens einmal ab
  assert.ok(game.bullets.every((x) => x.bounces <= 1));

  // Fokusverlust -> Client sendet 0 -> Panzer steht
  assert.ok(tank.alive);
  Object.assign(tank, { x: 100, y: 450, angle: 0 });
  a.input(C.KEY_UP);
  await sleep(100);
  a.input(0);
  await sleep(50); // Server verarbeitet das Loslassen
  const x0 = tank.x;
  await sleep(200);
  assert.strictEqual(tank.x, x0, 'Panzer fährt nach Loslassen weiter');
  await teardown(env);
});

test('Power-ups: erscheinen, Schild fängt einen Treffer ab, Schnellfeuer erlaubt mehr Kugeln, Tempo', async () => {
  const env = await setup(2);
  const [a, b] = env.bots;
  await startGame(env, { winType: 'kills', kills: 20 });
  const game = env.srv.room.game;
  // Erstes Power-up erscheint automatisch
  const withPu = await a.wait((m) => m.t === 's' && m.u.length > 0, (C.POWERUP_FIRST + 1.5) * 1000, 'Power-up');
  assert.ok(C.POWERUP_TYPES[withPu.u[0][3]], 'gültiger Typ');

  lineUp(game, a.id, b.id);
  const tb = game.tanks.get(b.id);
  game.powerups = [{ id: 900, x: tb.x, y: tb.y, type: 'shield' }];
  await b.waitEvent('pick', (e) => e[1] === b.id && e[2] === 0);
  const s1 = await b.wait((m) => m.t === 's');
  assert.ok(s1.p.find((p) => p[0] === b.id)[6] > 7, 'Schild-Restzeit');
  const absorbed = a.waitEvent('shield', (e) => e[1] === b.id);
  a.input(FIRE);
  await absorbed;
  await a.waitEvent('kill', (e) => e[2] === b.id, 3000); // zweiter Schuss trifft
  a.input(0);

  // Schnellfeuer
  const ta = game.tanks.get(a.id);
  await sleep(200);
  Object.assign(ta, { x: 100, y: 450, angle: 0 });
  game.powerups = [{ id: 901, x: ta.x, y: ta.y, type: 'rapid' }];
  await a.waitEvent('pick', (e) => e[1] === a.id && e[2] === 1);
  Object.assign(ta, { x: 100, y: 450, angle: -Math.PI / 2 + 0.3 });
  game.bullets = [];
  let maxOwn = 0;
  a.input(FIRE);
  for (let i = 0; i < 20; i++) {
    await sleep(50);
    ta.protectedUntil = game.time + 1;
    maxOwn = Math.max(maxOwn, game.bullets.filter((x) => x.owner === a.id).length);
  }
  a.input(0);
  assert.ok(maxOwn > 3 && maxOwn <= C.RAPID_MAX_BULLETS, `Schnellfeuer: ${maxOwn} Kugeln`);

  // Tempo
  await sleep(300);
  const tb2 = game.tanks.get(b.id);
  await b.waitEvent('spawn', (e) => e[1] === b.id, 4000);
  Object.assign(tb2, { x: 100, y: 100, angle: 0 });
  game.powerups = [{ id: 902, x: 100, y: 100, type: 'speed' }];
  await b.waitEvent('pick', (e) => e[1] === b.id && e[2] === 2);
  Object.assign(tb2, { x: 60, y: 100, angle: 0 });
  b.input(C.KEY_UP);
  await sleep(250);
  b.input(0);
  const dist = tb2.x - 60;
  assert.ok(dist > C.TANK_SPEED * 0.25 * 1.25, `Tempo zu langsam: ${dist}`);
  await teardown(env);
});

test('Teams: 8 Spieler 4/4, kein Friendly Fire, Teampunkte, Sieg bei Abschussziel', async () => {
  const env = await setup(8);
  const starts = await startGame(env, { mode: 'teams', winType: 'kills', kills: 5 });
  const players = starts[0].players;
  assert.strictEqual(players.filter((p) => p.team === 0).length, 4);
  assert.strictEqual(players.filter((p) => p.team === 1).length, 4);
  // Teams im Spiel == Teams in der Lobby
  for (const p of players) assert.strictEqual(p.team, env.bots[0].lobby.players.find((q) => q.id === p.id).team);

  const game = env.srv.room.game;
  await sleep(2100); // Spawnschutz abwarten
  const shooter = players[0];
  const mate = players.find((p) => p.team === shooter.team && p.id !== shooter.id);
  const enemies = players.filter((p) => p.team !== shooter.team);
  const bot = env.bots.find((x) => x.id === shooter.id);

  // Friendly Fire: Kugel fliegt durch den Teamkollegen
  lineUp(game, shooter.id, mate.id);
  bot.input(FIRE);
  await sleep(400);
  bot.input(0);
  assert.ok(game.tanks.get(mate.id).alive, 'Friendly Fire darf nicht treffen');
  assert.strictEqual(game.tanks.get(shooter.id).kills, 0);

  // 4 Gegner + 1 erneut -> 5 Teamabschüsse -> Sieg
  const end = env.bots[3].wait((m) => m.t === 'end', 15000, 'end');
  for (let k = 0; k < 5; k++) {
    const victim = enemies[k % enemies.length];
    await sleep(350);
    if (!game.tanks.get(victim.id).alive) await sleep(3200);
    lineUp(game, shooter.id, victim.id);
    const kill = bot.waitEvent('kill', (e) => e[2] === victim.id, 3000);
    bot.input(FIRE);
    await kill;
    bot.input(0);
  }
  const res = await end;
  assert.strictEqual(res.winner.type, 'team');
  assert.strictEqual(res.winner.team, shooter.team);
  assert.strictEqual(res.teamScores[shooter.team], 5);
  assert.strictEqual(res.ranking.length, 8);
  assert.strictEqual(env.srv.room.phase, 'results');
  await teardown(env);
});

test('Ende per Zeitlimit, Rangliste, Zurück zur Lobby (nur Host), Nachzügler wartet', async () => {
  const env = await setup(3);
  const [a, b, c] = env.bots;
  await startGame(env, { mode: 'ffa', winType: 'time', minutes: 3 });
  const game = env.srv.room.game;
  const st = await a.wait((m) => m.t === 's');
  assert.ok(st.tl > 170 && st.tl <= 180, 'Restzeit wird gesendet');

  // Nachzügler sieht "Spiel läuft"
  const late = new Bot(env.srv.port, 'Spät');
  await late.open();
  env.bots.push(late);
  const hello = await late.find((m) => m.t === 'hello');
  assert.strictEqual(hello.phase, 'game');
  assert.strictEqual((await late.join()).code, 'busy');

  // Ein Abschuss, dann Zeit ablaufen lassen
  await sleep(2100);
  lineUp(game, b.id, c.id);
  b.input(FIRE);
  await b.waitEvent('kill', (e) => e[2] === c.id);
  b.input(0);
  game.timeLimit = game.time + 0.5;
  const res = await a.wait((m) => m.t === 'end', 3000, 'end');
  assert.strictEqual(res.reason, 'time');
  assert.deepStrictEqual(res.winner, { type: 'player', id: b.id });
  assert.strictEqual(res.ranking[0].id, b.id);
  await late.find((m) => m.t === 'phase' && m.phase === 'results');

  // Nicht-Host kann nicht zurück
  b.send({ t: 'toLobby' });
  await sleep(150);
  assert.strictEqual(env.srv.room.phase, 'results');
  const back = [a, b, c, late].map((x) => x.wait((m) => m.t === 'phase' && m.phase === 'lobby', 2000, 'phase lobby'));
  a.send({ t: 'toLobby' });
  await Promise.all(back);
  // Nachzügler kann jetzt beitreten
  assert.strictEqual((await late.join()).t, 'joined');
  const l = await a.wait((m) => m.t === 'lobby' && m.players.length === 4);
  assert.strictEqual(new Set(l.players.map((p) => p.colorIndex)).size, 4);
  // Zweite Partie startet wieder
  await startGame(env, { winType: 'kills', kills: 5 });
  await teardown(env);
});

test('Verbindungsabbruch: Panzer verschwindet, Punkte bleiben, Ende bei < 2 Spielern', async () => {
  const env = await setup(3);
  const [a, b, c] = env.bots;
  await startGame(env, { mode: 'ffa', winType: 'kills', kills: 10 });
  const game = env.srv.room.game;
  await sleep(2100);
  lineUp(game, c.id, b.id);
  c.input(FIRE);
  await c.waitEvent('kill', (e) => e[2] === b.id);
  c.input(0);
  await c.close();
  await a.waitEvent('leave', (e) => e[1] === c.id);
  const st = await a.wait((m) => m.t === 's');
  assert.ok(!st.p.find((p) => p[0] === c.id), 'Panzer des Getrennten muss weg sein');
  const sc = await a.find((m) => m.t === 'sc' && m.p.find((p) => p[0] === c.id)[3] === 0, 0);
  assert.strictEqual(sc.p.find((p) => p[0] === c.id)[1], 1, 'Punkte bleiben erhalten');
  assert.strictEqual(env.srv.room.phase, 'game', 'mit 2 Spielern läuft es weiter');
  const end = a.wait((m) => m.t === 'end', 2000, 'end');
  await b.close();
  const res = await end;
  assert.strictEqual(res.reason, 'players');
  const gone = res.ranking.find((p) => p.id === c.id);
  assert.strictEqual(gone.connected, false);
  assert.strictEqual(gone.kills, 1);
  // Host (a) ist allein und kann zurück zur Lobby
  a.send({ t: 'toLobby' });
  await a.wait((m) => m.t === 'phase' && m.phase === 'lobby');
  await teardown(env);
});

test('Bots: Solo-Spiel, Rechte, nicht trainierte Stufe, Lobby-Limit, Ende ohne Menschen', async () => {
  // 1 Mensch + Soldat: Bot bewegt sich und schießt
  let env = await setup(1);
  let [host] = env.bots;
  const pos = (m, id) => { const p = m.p.find((q) => q[0] === id); return p && [p[1], p[2]]; };

  // Nicht-Host darf keinen Bot hinzufügen, nicht trainierte Stufe wird abgelehnt
  const guest = new Bot(env.srv.port, 'Gast');
  await guest.open(); await guest.join(); env.bots.push(guest);
  guest.send({ t: 'addBot', level: 'rookie' });
  await sleep(150);
  assert.strictEqual(env.srv.room.bots().length, 0, 'Nicht-Host hat Bot hinzugefügt');
  host.send({ t: 'addBot', level: 'mirror' });
  const err = await host.wait((m) => m.t === 'error', 2000, 'Fehler nicht trainiert');
  assert.strictEqual(err.msg, 'Diese Stufe ist noch nicht trainiert.');
  assert.strictEqual(env.srv.room.bots().length, 0);
  const lv = host.lobby.botLevels;
  assert.ok(lv.find((l) => l.id === 'soldier').available && !lv.find((l) => l.id === 'mirror').available);
  await guest.close(); env.bots.pop();
  await sleep(100);

  host.send({ t: 'addBot', level: 'soldier' });
  const l = await host.wait((m) => m.t === 'lobby' && m.players.length === 2, 2000, 'Bot in Lobby');
  const botInfo = l.players.find((p) => p.kind === 'bot');
  assert.strictEqual(botInfo.level, 'soldier');
  assert.strictEqual(botInfo.name, 'Bot Soldat 1');
  host.send({ t: 'botLevel', id: botInfo.id, level: 'rookie' });
  const l2 = await host.wait((m) => m.t === 'lobby' && m.players.find((p) => p.id === botInfo.id).level === 'rookie');
  assert.strictEqual(l2.players.find((p) => p.id === botInfo.id).name, 'Bot Rookie 1');
  host.send({ t: 'botLevel', id: botInfo.id, level: 'soldier' });
  await host.wait((m) => m.t === 'lobby' && m.players.find((p) => p.id === botInfo.id).level === 'soldier');

  const start = host.wait((m) => m.t === 'start', 3000, 'start');
  host.send({ t: 'start' });
  const sm = await start;
  assert.strictEqual(sm.players.find((p) => p.id === botInfo.id).kind, 'bot');
  assert.strictEqual(sm.players.find((p) => p.id === host.id).kind, 'human');
  const first = await host.wait((m) => m.t === 's', 2000);
  const p0 = pos(first, botInfo.id);
  const moved = await host.wait((m) => {
    if (m.t !== 's') return false;
    const p = pos(m, botInfo.id);
    return p && Math.hypot(p[0] - p0[0], p[1] - p0[1]) > 5;
  }, 3000, 'Bot bewegt sich');
  assert.ok(moved);
  // Sichtlinie herstellen (sonst hängt der Schuss vom Zufall ab), großzügiges Timeout
  const shot = host.waitEvent('shot', (e) => e[1] === botInfo.id, 20000);
  lineUp(env.srv.room.game, botInfo.id, host.id);
  await shot;
  await teardown(env);

  // Lobby-Limit: 7 Menschen + 1 Bot, 9. Mensch ersetzt den Bot; 8 Menschen: kein Bot
  env = await setup(7);
  host = env.bots[0];
  host.send({ t: 'addBot', level: 'rookie' });
  await host.wait((m) => m.t === 'lobby' && m.players.length === 8, 2000, 'Bot als 8. Spieler');
  const eighth = new Bot(env.srv.port, 'Acht');
  await eighth.open(); env.bots.push(eighth);
  assert.strictEqual((await eighth.join()).t, 'joined', 'Mensch ersetzt Bot');
  await host.find((m) => m.t === 'lobby' && m.players.length === 8 && m.players.every((p) => p.kind === 'human'), 0, 2000);
  assert.strictEqual(env.srv.room.bots().length, 0);
  host.send({ t: 'addBot', level: 'rookie' });
  await sleep(200);
  assert.strictEqual(env.srv.room.players.size, 8, 'Bot bei voller Lobby abgelehnt');
  assert.strictEqual(env.srv.room.bots().length, 0);
  await teardown(env);

  // Regression: Beitritt mit vergebenem Namen in voller Lobby wirft den Bot nicht hinaus
  env = await setup(7);
  host = env.bots[0];
  host.send({ t: 'addBot', level: 'rookie' });
  await host.wait((m) => m.t === 'lobby' && m.players.length === 8, 2000, 'Bot als 8. Spieler');
  const dupe = new Bot(env.srv.port, 'x');
  await dupe.open(); env.bots.push(dupe);
  assert.strictEqual((await dupe.join(env.bots[1].name)).t, 'joinError', 'doppelter Name abgelehnt');
  await sleep(100);
  assert.strictEqual(env.srv.room.bots().length, 1, 'Bot trotz Fehler entfernt');
  assert.strictEqual(env.srv.room.players.size, 8);
  await teardown(env);

  // Teams: 1 Mensch + 3 Bots startet, Teams gleich groß
  env = await setup(1);
  host = env.bots[0];
  host.send({ t: 'settings', mode: 'teams', winType: 'kills', kills: 10, minutes: 3 });
  await host.wait((m) => m.t === 'lobby' && m.settings.mode === 'teams');
  for (let i = 0; i < 3; i++) host.send({ t: 'addBot', level: 'rookie' });
  const lt = await host.wait((m) => m.t === 'lobby' && m.players.length === 4, 2000);
  assert.strictEqual(lt.players.filter((p) => p.team === 0).length, 2);
  assert.strictEqual(lt.players.filter((p) => p.team === 1).length, 2);
  const st = host.wait((m) => m.t === 'start', 3000);
  host.send({ t: 'start' });
  await st;
  await teardown(env);

  // 1 Mensch + 2 Bots: Mensch geht -> Partie endet sofort
  env = await setup(1);
  host = env.bots[0];
  host.send({ t: 'addBot', level: 'rookie' });
  host.send({ t: 'addBot', level: 'soldier' });
  await host.wait((m) => m.t === 'lobby' && m.players.length === 3, 2000);
  const st2 = host.wait((m) => m.t === 'start', 3000);
  host.send({ t: 'start' });
  await st2;
  await host.wait((m) => m.t === 's', 2000);
  const watcher = new Bot(env.srv.port, 'Zuschauer');
  await watcher.open(); env.bots.push(watcher);
  await watcher.find((m) => m.t === 'hello');
  await host.close();
  await watcher.wait((m) => m.t === 'phase' && m.phase === 'lobby', 1000, 'Phase Lobby');
  const after = watcher.msgs.length;
  await sleep(500);
  assert.ok(!watcher.msgs.slice(after).some((m) => m.t === 's'), 'Zustand nach Abgang des Menschen');
  assert.strictEqual(env.srv.room.game, null);
  assert.strictEqual(env.srv.room.bots().length, 0, 'Bots nach Abgang verworfen');
  env.bots.shift();
  await teardown(env);
});

test('Überleben: 1 Mensch startet ohne Lobby-Bots, Wellen-Bots, sv im Zustand, Ende mit Welle', async () => {
  const env = await setup(1);
  const [host] = env.bots;
  host.send({ t: 'settings', mode: 'survival' });
  const lob = await host.wait((m) => m.t === 'lobby' && m.settings.mode === 'survival', 2000, 'Modus Überleben');
  assert.strictEqual(lob.minPlayers, 1);
  host.send({ t: 'addBot', level: 'rookie' });
  const err = await host.wait((m) => m.t === 'error', 2000, 'Bot abgelehnt');
  assert.strictEqual(err.msg, 'Im Überlebensmodus kommen die Bots in Wellen.');
  const [sm] = await startGame(env);
  assert.strictEqual(sm.mode, 'survival');
  assert.strictEqual(sm.players.length, 3, '1 Mensch + 2 Wellen-Bots');
  assert.strictEqual(sm.players.filter((p) => p.kind === 'bot').length, 2);
  const st = await host.wait((m) => m.t === 's' && m.sv, 2000, 'sv');
  assert.strictEqual(st.sv.wave, 1);
  assert.strictEqual(st.sv.lives[host.id], 3);
  assert.strictEqual(st.tl, null);
  // Alle Leben verbrauchen -> Ende mit Wellen
  const game = env.srv.room.game;
  const end = host.wait((m) => m.t === 'end', 4000, 'Ende');
  const me = game.tanks.get(host.id);
  const killer = [...game.tanks.values()].find((t) => t.kind === 'bot');
  const { kill } = require('../server/game/bullets');
  for (let i = 0; i < 3; i++) { me.protectedUntil = 0; kill(game, me, killer); me.alive = true; }
  const r = await end;
  assert.strictEqual(r.reason, 'survival');
  assert.strictEqual(r.waves, 1);
  assert.deepStrictEqual(r.ranking.map((x) => x.id), [host.id]);
  await teardown(env);
});

test('Bot-Gehirn: br nur nach {t:brain,on:true}, ein Eintrag je Bot, danach wieder aus', async () => {
  const env = await setup(1);
  const [host] = env.bots;
  host.send({ t: 'addBot', level: 'soldier' });
  const l = await host.wait((m) => m.t === 'lobby' && m.players.length === 2, 2000, 'Bot in Lobby');
  const botId = l.players.find((p) => p.kind === 'bot').id;
  host.send({ t: 'start' });
  await host.wait((m) => m.t === 'start', 3000, 'start');
  const s0 = await host.wait((m) => m.t === 's', 2000);
  assert.strictEqual(s0.br, undefined, 'br ohne Anfrage');
  host.send({ t: 'brain', on: true });
  const withBr = await host.wait((m) => m.t === 's' && m.br && m.br.length > 0, 3000, 'br im Zustand');
  assert.strictEqual(withBr.br.length, 1);
  const [id, action, conf, label] = withBr.br[0];
  assert.strictEqual(id, botId);
  assert.ok(Number.isInteger(action) && action >= 0 && action <= 17, 'Aktion 0..17');
  assert.ok(conf === -1 || (conf >= 0 && conf <= 1));
  assert.strictEqual(typeof label, 'string');
  host.send({ t: 'brain', on: false });
  await sleep(200);
  const after = await host.wait((m) => m.t === 's', 2000);
  assert.strictEqual(after.br, undefined, 'br nach Ausschalten');
  assert.strictEqual(env.srv.room.game.brainEnabled, false);
  await teardown(env);
});

test('Last: 8 Bots fahren und schießen 8 s lang (Tickrate, Updaterate, Paketgröße)', async () => {
  const env = await setup(8);
  await startGame(env, { mode: 'ffa', winType: 'kills', kills: 30 });
  const game = env.srv.room.game;
  const t0 = Date.now();
  const gt0 = game.time;
  const counts = env.bots.map((b) => b.msgs.length);
  // Einfache KI: zum nächsten Gegner drehen, fahren, feuern
  const timer = setInterval(() => {
    for (const bot of env.bots) {
      const s = bot.state;
      if (!s) continue;
      const me = s.p.find((p) => p[0] === bot.id);
      if (!me || !(me[4] & 1)) { bot.input(0); continue; }
      let best = null;
      let bd = Infinity;
      for (const o of s.p) {
        if (o[0] === bot.id || !(o[4] & 1)) continue;
        const d = Math.hypot(o[1] - me[1], o[2] - me[2]);
        if (d < bd) { bd = d; best = o; }
      }
      let k = C.KEY_UP;
      if (best) {
        let diff = Math.atan2(best[2] - me[2], best[1] - me[1]) - me[3];
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        if (diff > 0.12) k |= C.KEY_RIGHT;
        else if (diff < -0.12) k |= C.KEY_LEFT;
        if (Math.abs(diff) < 0.35) k |= FIRE;
      }
      if (Math.random() < 0.15) k = (k & ~C.KEY_UP) | C.KEY_DOWN;
      bot.input(k);
    }
  }, 100);
  await sleep(8000);
  clearInterval(timer);
  const wall = (Date.now() - t0) / 1000;
  const sim = game.time - gt0;
  assert.ok(Math.abs(sim - wall) < 0.3, `Simulation hinkt hinterher: ${sim.toFixed(2)}s in ${wall.toFixed(2)}s`);
  const sizes = [];
  env.bots.forEach((b, i) => {
    const states = b.msgs.slice(counts[i]).filter((m) => m.t === 's');
    const rate = states.length / wall;
    assert.ok(rate > 27 && rate < 33, `Bot ${i} Updaterate ${rate.toFixed(1)}/s`);
    for (const s of states.slice(-50)) { const { _at, ...raw } = s; sizes.push(JSON.stringify(raw).length); }
  });
  for (const tk of game.tanks.values()) {
    assert.ok(tk.x >= C.TANK_RADIUS && tk.x <= C.ARENA_W - C.TANK_RADIUS, 'Panzer außerhalb der Arena');
    for (const w of game.walls) {
      const cx = Math.max(w.x, Math.min(tk.x, w.x + w.w));
      const cy = Math.max(w.y, Math.min(tk.y, w.y + w.h));
      assert.ok(Math.hypot(cx - tk.x, cy - tk.y) >= C.TANK_RADIUS - 0.5, 'Panzer steckt in einer Wand');
    }
  }
  const avg = sizes.reduce((x, y) => x + y, 0) / sizes.length;
  const kills = [...game.tanks.values()].reduce((s, t) => s + t.kills, 0);
  const deaths = [...game.tanks.values()].reduce((s, t) => s + t.deaths, 0);
  console.log(`      Ø Zustandsgröße ${Math.round(avg)} Byte -> ${(avg * 30 * 8 / 1024).toFixed(0)} KB/s für 8 Spieler; ` +
    `Bot-Abschüsse: ${kills}, Tode: ${deaths}`);
  assert.ok(avg < 3000, 'Zustand zu groß');
  assert.ok(deaths >= kills, 'Wertung inkonsistent');
  await teardown(env);
});

test('Fortschritt: /data/progress.json (404 ohne Datei, 200 mit Datei, no-store) und /progress', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const get = (port, p) => new Promise((resolve, reject) => {
    require('http').get({ host: '127.0.0.1', port, path: p }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-models-'));
  const srv = await createServer({ port: 0, host: '127.0.0.1', recordDir: null, modelsDir: dir });
  try {
    let r = await get(srv.port, '/data/progress.json');
    assert.strictEqual(r.status, 404);
    assert.ok(typeof JSON.parse(r.body).message === 'string');
    assert.strictEqual(r.headers['cache-control'], 'no-store');
    const sample = { matchesRecorded: 3, generations: [] };
    fs.writeFileSync(path.join(dir, 'progress.json'), JSON.stringify(sample));
    r = await get(srv.port, '/data/progress.json');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(JSON.parse(r.body), sample);
    assert.strictEqual(r.headers['cache-control'], 'no-store');
    r = await get(srv.port, '/progress');
    assert.strictEqual(r.status, 200);
    assert.ok(/text\/html/.test(r.headers['content-type']) && r.body.includes('Fortschritt'));
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ Runner

(async () => {
  let failed = 0;
  console.log('\nTank Arena – automatische Tests\n');
  for (const t of tests) {
    const start = Date.now();
    try {
      await t.fn();
      console.log(`  ✔ ${t.name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
    } catch (e) {
      failed++;
      console.log(`  ✘ ${t.name}\n      ${e.stack.split('\n').slice(0, 3).join('\n      ')}`);
    }
  }
  console.log(failed ? `\n${failed} Test(s) fehlgeschlagen.\n` : `\nAlle ${tests.length} Tests bestanden.\n`);
  process.exit(failed ? 1 : 0);
})();
