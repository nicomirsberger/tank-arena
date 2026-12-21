/**
 * Zuschauermodus (Task D2): Menschen ohne Panzer, Bots spielen gegeneinander.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { Room } = require('../../server/room');

function fakeWs() {
  const ws = { readyState: 1, sent: [], send: (m) => ws.sent.push(JSON.parse(m)), bufferedAmount: 0 };
  return ws;
}

function makeRoom() {
  const room = new Room({ recordDir: null });
  const msg = (ws, obj) => room.onMessage(ws, JSON.stringify(obj));
  const join = (name) => {
    const ws = fakeWs();
    room.clients.add(ws);
    msg(ws, { t: 'join', name });
    assert.ok(ws.playerId, `${name} beigetreten`);
    return ws;
  };
  const errors = (ws) => ws.sent.filter((m) => m.t === 'error').map((m) => m.msg);
  const lastLobby = (ws) => ws.sent.filter((m) => m.t === 'lobby').pop();
  return { room, msg, join, errors, lastLobby };
}

test('Zuschauer + 2 Bots: Start erlaubt, genau 2 Panzer, Zuschauer hat keinen', (t) => {
  const { room, msg, join, lastLobby } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  msg(host, { t: 'spectate', on: true });
  assert.strictEqual(room.players.get(host.playerId).spectator, true);
  const me = lastLobby(host).players.find((p) => p.id === host.playerId);
  assert.strictEqual(me.spectator, true, 'Lobby meldet den Zuschauer');
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'addBot', level: 'soldier' });
  msg(host, { t: 'start' });
  assert.strictEqual(room.phase, 'game');
  assert.strictEqual(room.game.tanks.size, 2);
  assert.ok(!room.game.tanks.has(host.playerId));
  const start = host.sent.find((m) => m.t === 'start');
  assert.ok(start && start.players.every((p) => p.kind === 'bot'));
});

test('Zuschauer + 1 Bot: zu wenige Panzer, Start abgelehnt', (t) => {
  const { room, msg, join, errors } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  msg(host, { t: 'spectate', on: true });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'start' });
  assert.strictEqual(room.phase, 'lobby');
  assert.ok(errors(host).some((e) => /mindestens 2/.test(e)));
});

test('Zuschauer trennt sich: Partie endet, Bots werden entfernt, Phase lobby', (t) => {
  const { room, msg, join } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  msg(host, { t: 'spectate', on: true });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'start' });
  const game = room.game;
  room.disconnect(host);
  assert.ok(game.ended, 'Partie beendet');
  assert.strictEqual(room.game, null);
  assert.strictEqual(room.players.size, 0, 'Bots entfernt');
  assert.strictEqual(room.phase, 'lobby');
});

test('Zuschauer hält die Partie am Leben, wenn der letzte spielende Mensch geht', (t) => {
  const { room, msg, join } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  const ben = join('Ben');
  msg(host, { t: 'spectate', on: true });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'start' });
  assert.strictEqual(room.game.tanks.size, 3);
  const game = room.game;
  room.disconnect(ben);
  assert.ok(!game.ended, 'Bots spielen weiter, solange jemand zuschaut');
  assert.strictEqual(room.phase, 'game');
  assert.strictEqual(room.bots().length, 2);
});

test('Überleben: Zuschauen gesperrt, Start mit Zuschauer abgelehnt', (t) => {
  const { room, msg, join, errors } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  msg(host, { t: 'spectate', on: true });
  msg(host, { t: 'settings', mode: 'survival' });
  msg(host, { t: 'start' });
  assert.strictEqual(room.phase, 'lobby', 'Start abgelehnt');
  assert.ok(errors(host).some((e) => /Überleben/.test(e)));
  // Ausschalten geht immer, Einschalten im Überlebensmodus nicht
  msg(host, { t: 'spectate', on: false });
  assert.strictEqual(room.players.get(host.playerId).spectator, false);
  msg(host, { t: 'spectate', on: true });
  assert.strictEqual(room.players.get(host.playerId).spectator, false);
  assert.ok(errors(host).filter((e) => /Überleben/.test(e)).length >= 2);
});

test('Eingaben eines Zuschauers werden ignoriert; Zuschauer sieht alles (auch getarnte Bots)', (t) => {
  const { room, msg, join } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  msg(host, { t: 'spectate', on: true });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'start' });
  const calls = [];
  const orig = room.game.setInput.bind(room.game);
  room.game.setInput = (id, k) => { calls.push([id, k]); orig(id, k); };
  msg(host, { t: 'input', k: 4 });
  assert.deepStrictEqual(calls, []);
  // Allwissende Sicht: getarnter Bot fehlt nicht im Zustand
  const [bot] = [...room.game.tanks.values()];
  bot.cloakUntil = room.game.time + 5;
  host.sent.length = 0;
  room.game.sendState();
  const s = host.sent.find((m) => m.t === 's');
  assert.ok(s && s.p.some((e) => e[0] === bot.id), 'getarnter Bot für Zuschauer sichtbar');
});

test('Teams: Zuschauer bekommt kein Team und zählt nicht zu den 4 Spielern', (t) => {
  const { room, msg, join, errors } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  msg(host, { t: 'settings', mode: 'teams' });
  msg(host, { t: 'spectate', on: true });
  assert.strictEqual(room.players.get(host.playerId).team, null);
  for (let i = 0; i < 3; i++) msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'start' });
  assert.strictEqual(room.phase, 'lobby');
  assert.ok(errors(host).some((e) => /mindestens 4/.test(e)));
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'start' });
  assert.strictEqual(room.phase, 'game');
  const teams = [...room.game.tanks.values()].map((k) => k.team);
  assert.deepStrictEqual(teams.filter((x) => x === 0).length, 2);
  assert.deepStrictEqual(teams.filter((x) => x === 1).length, 2);
});

test('Zuschauer trennt sich, ein spielender Mensch + ein Bot bleiben: Partie läuft weiter', (t) => {
  const { room, msg, join } = makeRoom();
  t.after(() => room.stopGame());
  const host = join('Anna');
  const ben = join('Ben');
  msg(host, { t: 'spectate', on: true });
  msg(host, { t: 'addBot', level: 'rookie' });
  msg(host, { t: 'start' });
  const game = room.game;
  assert.strictEqual(game.tanks.size, 2);
  room.disconnect(host);
  assert.ok(!game.ended, 'Partie läuft weiter');
  assert.strictEqual(room.phase, 'game');
  assert.strictEqual(room.game, game);
  assert.strictEqual(room.bots().length, 1, 'Bot bleibt');
  assert.ok(room.players.has(ben.playerId));
});
