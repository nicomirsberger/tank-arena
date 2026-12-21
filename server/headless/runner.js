#!/usr/bin/env node
/**
 * Headless-Runner: Simulation ohne Netzwerk, gesteuert über JSON-Zeilen (stdin -> stdout).
 * Dient dem Python-Code (ml/) zum Spielen schneller als Echtzeit, Aufzeichnen und Neuberechnen von Merkmalen.
 * Pro Befehl genau eine Antwortzeile; Logs nur auf stderr.
 *
 * Befehle: match | record | refeaturize | quit  (Details siehe Plan, Task 9).
 */
const fs = require('fs');
const readline = require('readline');
const C = require('../constants');
const { Game } = require('../game');
const { mergeRects, MAP_STYLES } = require('../map');
const { createScriptedPolicy } = require('../bots/policies/scripted');
const { mulberry32 } = require('../util/rng');
const { BotController } = require('../bots/BotController');
const { createPolicy, loadModels } = require('../bots/levels');
const { loadModel, createMlpPolicy } = require('../bots/policies/mlp');
const { Recorder } = require('../recording/Recorder');
const { buildView } = require('../bots/view');
const { extractFeatures, FEATURE_NAMES, FEATURES_VERSION } = require('../bots/features');

const MODES = ['ffa', 'teams', 'survival'];
const r4 = (v) => Math.round(v * 10000) / 10000;
const MAX_STEP_PX = 40; // mehr pro Tick ist kein Fahren, sondern ein Respawn

/** Prüft den Befehl und baut je Bot eine Policy; wirft bei ungültiger Eingabe (-> ok:false). */
function parseMatch(cmd) {
  const mode = cmd.mode || 'ffa';
  if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
  const seed = cmd.seed === undefined ? 1 : cmd.seed;
  if (!Number.isFinite(seed)) throw new Error('seed must be a number');
  const seconds = cmd.seconds === undefined ? 120 : cmd.seconds;
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 36000) throw new Error('seconds must be in (0, 36000]');
  if (!Array.isArray(cmd.bots) || cmd.bots.length < 1 || cmd.bots.length > 8) throw new Error('bots must be a list of 1..8 entries');
  const mapStyle = cmd.mapStyle === undefined ? 'standard' : cmd.mapStyle;
  if (!MAP_STYLES.includes(mapStyle)) throw new Error(`unknown map style: ${mapStyle}`);
  const models = typeof cmd.modelsDir === 'string' ? loadModels(cmd.modelsDir) : loadModels();
  const specs = cmd.bots.map((b, i) => {
    if (!b || typeof b !== 'object') throw new Error(`bot ${i}: invalid entry`);
    const policyKind = b.policy || 'rules';
    if (!['rules', 'level', 'mlp', 'scripted'].includes(policyKind)) throw new Error(`bot ${i}: unknown policy: ${policyKind}`);
    const rng = mulberry32((Math.imul(seed >>> 0, 2654435761) + i + 1) >>> 0);
    if (policyKind === 'scripted') {
      try {
        return { level: 'scripted', policy: createScriptedPolicy(b.name) };
      } catch (err) {
        throw new Error(`bot ${i}: ${err.message}`);
      }
    }
    if (policyKind === 'mlp') {
      const model = loadModel(b.model);
      if (!model) throw new Error(`bot ${i}: invalid mlp model`);
      const temperature = b.temperature === undefined ? undefined : Number(b.temperature);
      if (temperature !== undefined && !(temperature > 0 && temperature <= 5)) throw new Error(`bot ${i}: temperature must be in (0, 5]`);
      return { level: 'mlp', policy: createMlpPolicy(model, { greedy: !!b.greedy, temperature, label: 'Modell' }) };
    }
    const level = b.level || 'soldier';
    // Policy erst im Controller bauen, damit Adaptiv an die Kill-Statistik kommt
    const make = (getStats) => {
      try {
        return createPolicy(level, { models, rng, getStats });
      } catch (err) {
        throw new Error(`bot ${i}: ${err.message}`);
      }
    };
    make(() => ({ botKills: 0, botDeaths: 0, humanKills: 0, humanDeaths: 0 })); // früh prüfen (-> ok:false)
    return { level, policyFactory: make };
  });
  return { mode, seed, seconds, specs, mapStyle };
}

/** Spielt eine Partie bis zum Ende; optional mit Recorder. Liefert { result, file }. */
async function playMatch(cmd, recordFile) {
  const { mode, seed, seconds, specs, mapStyle } = parseMatch(cmd);
  const settings = { mode, winType: 'time', kills: 0, minutes: seconds / 60 };
  const players = specs.map((s, i) => ({
    id: i + 1,
    name: `Bot ${C.BOT_LEVEL_LABELS[s.level] || 'Modell'} ${i + 1}`,
    colorIndex: i % C.COLORS.length,
    team: mode === 'ffa' ? null : (mode === 'teams' ? i % 2 : 0),
    kind: mode === 'survival' ? 'human' : 'bot',
    level: s.level,
  }));
  let result = null;
  const game = new Game({
    players, settings, rng: mulberry32(seed),
    mapStyle, broadcast() {}, sendState() {}, onEnd: (r) => { result = r; },
  });
  specs.forEach((s, i) => game.addController(new BotController({ tankId: i + 1, policy: s.policy, policyFactory: s.policyFactory, decideEvery: C.BOT_DECIDE_EVERY })));

  const stats = new Map(players.map((p) => [p.id, { shots: 0, hits: 0, distance: 0 }]));
  game.on('shot', (tank) => { const s = stats.get(tank.id); if (s) s.shots++; });
  // Treffer = Kugel/Mine eines Bots trifft einen anderen Panzer (auch Abwehr durch Schutz/Schild); Selbsttreffer zählen nicht
  game.on('hit', (victim, bullet) => {
    const s = bullet.owner !== victim.id && stats.get(bullet.owner);
    if (s) s.hits++;
  });

  let rec = null;
  if (recordFile) rec = new Recorder({ file: recordFile, game, players, settings }).start();
  // Gefahrene Strecke (px) je Panzer; Sprünge beim Respawn zählen nicht
  const lastPos = new Map();
  const trackDistance = () => {
    for (const p of players) {
      const tank = game.tanks.get(p.id);
      const prev = lastPos.get(p.id);
      if (tank && tank.alive && prev) {
        const d = Math.hypot(tank.x - prev.x, tank.y - prev.y);
        if (d < MAX_STEP_PX) stats.get(p.id).distance += d;
      }
      lastPos.set(p.id, tank && tank.alive ? { x: tank.x, y: tank.y } : null);
    }
  };
  const maxTicks = Math.ceil(seconds * C.TICK_RATE) + 10;
  trackDistance();
  for (let i = 0; i < maxTicks && !game.ended; i++) { game.step(1 / C.TICK_RATE); trackDistance(); }
  if (!game.ended) game.finish('time');
  if (rec) await rec.done;

  const bots = players.map((p, i) => {
    const tank = game.tanks.get(p.id);
    const s = stats.get(p.id);
    return { index: i, id: p.id, kills: tank.kills, deaths: tank.deaths, ...s, distance: Math.round(s.distance) };
  });
  return {
    result: {
      duration: result.duration, reason: result.reason, winner: result.winner, teamScores: result.teamScores, bots,
      mapFallback: game.map.fallback || null,
    },
    file: rec ? rec.file : undefined,
  };
}

/** Baut aus einem Snapshot ein minimales Spielobjekt, das buildView versteht. */
function gameFromSnap(snap, header) {
  const grid = header.map.grid;
  const until = (rem) => snap.t + rem;
  const tanks = new Map();
  for (const k of snap.tanks) {
    tanks.set(k.id, {
      id: k.id, team: k.team, x: k.x, y: k.y, angle: k.angle, alive: k.alive, connected: true,
      protectedUntil: until(k.protected), shieldUntil: until(k.shield), rapidUntil: until(k.rapid),
      speedUntil: until(k.speed), ricochetUntil: until(k.ricochet), cloakUntil: until(k.cloak),
      revealedUntil: until(k.revealed), mines: k.mines, lastShot: k.lastShot,
    });
  }
  return {
    time: snap.t, tanks, bullets: snap.bullets, powerups: snap.powerups, mines: snap.mines,
    map: { grid }, walls: mergeRects(grid),
  };
}

function refeaturize(inPath, outPath) {
  const lines = fs.readFileSync(inPath, 'utf8').split('\n').filter((l) => l.trim());
  const out = [];
  let header = null;
  let game = null;
  let samples = 0;
  let prevKeys = new Map(); // Tasten je Panzer aus der vorherigen Abtastrunde (wie im Recorder)
  let curKeys = new Map();
  for (const line of lines) {
    let obj;
    try { obj = JSON.parse(line); } catch (err) { break; } // abgeschnittene letzte Zeile (unterbrochene Partie)
    if (obj.type === 'header') {
      header = { ...obj, featureNames: FEATURE_NAMES, featuresVersion: FEATURES_VERSION };
      out.push(JSON.stringify(header));
      continue;
    }
    if (!header) throw new Error('recording has no header');
    if (obj.type === 'snap') {
      game = gameFromSnap(obj, header);
      prevKeys = curKeys;
      curKeys = new Map();
    }
    if (obj.type === 'sample') {
      if (!game) throw new Error('sample before snap');
      obj.feat = Array.from(extractFeatures(buildView(game, obj.tank), prevKeys.get(obj.tank) || 0), r4);
      curKeys.set(obj.tank, obj.keys || 0);
      samples++;
    }
    out.push(JSON.stringify(obj));
  }
  fs.writeFileSync(outPath, out.join('\n') + '\n');
  return samples;
}

async function handle(cmd) {
  switch (cmd && cmd.cmd) {
    case 'match': return { ok: true, ...(await playMatch(cmd)) };
    case 'record': {
      if (typeof cmd.out !== 'string' || !cmd.out) throw new Error('record needs "out"');
      return { ok: true, ...(await playMatch(cmd, cmd.out)) };
    }
    case 'refeaturize': {
      if (typeof cmd.in !== 'string' || typeof cmd.out !== 'string') throw new Error('refeaturize needs "in" and "out"');
      return { ok: true, samples: refeaturize(cmd.in, cmd.out) };
    }
    default: throw new Error(`unknown command: ${cmd && cmd.cmd}`);
  }
}

function main() {
  const rl = readline.createInterface({ input: process.stdin });
  let queue = Promise.resolve();
  const reply = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  rl.on('line', (line) => {
    if (!line.trim()) return;
    queue = queue.then(async () => {
      let cmd;
      try {
        cmd = JSON.parse(line);
      } catch (err) {
        return reply({ ok: false, error: `bad JSON: ${err.message}` });
      }
      if (cmd && cmd.cmd === 'quit') {
        process.stdout.write('', () => process.exit(0));
        return reply({ ok: true });
      }
      try {
        reply(await handle(cmd));
      } catch (err) {
        reply({ ok: false, error: err.message });
      }
    });
  });
  rl.on('close', () => { queue.then(() => process.exit(0)); });
}

if (require.main === module) main();
module.exports = { playMatch, refeaturize };
