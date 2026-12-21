#!/usr/bin/env node
/**
 * Inferenzzeit je Entscheidung: buildView + extractFeatures + policy.decide, gemessen an Zuständen
 * einer Headless-Partie (4 Soldaten, Seed 1). Aufruf: node server/bench/inference.js [--decisions 3000] [--json]
 * Ausgabe (JSON): { decisions, budgetMs, tickMs, policies: { rules|mirror|elite|adaptive: {meanUs,p50Us,p99Us,maxUs} }, featuresMeanUs }
 * Fehlt ein Modell, fehlt dessen Eintrag. Mikrosekunden = Nanosekunden aus process.hrtime.bigint() / 1000.
 */
const C = require('../constants');
const { Game } = require('../game');
const { mulberry32 } = require('../util/rng');
const { BotController } = require('../bots/BotController');
const { createPolicy, loadModels } = require('../bots/levels');
const { buildView } = require('../bots/view');
const { extractFeatures } = require('../bots/features');

const WARMUP = 200;
const BUDGET_MS = 100;       // Entscheidungsabstand der Bots (BOT_DECIDE_EVERY Ticks bei 60 Hz ist 100 ms)
const SAMPLE_EVERY = 2;      // Ticks zwischen zwei Messpunkten
const POLICIES = [['rules', 'soldier'], ['mirror', 'mirror'], ['elite', 'elite'], ['adaptive', 'adaptive']];

const nowNs = () => process.hrtime.bigint();
const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
const round1 = (v) => Math.round(v * 10) / 10;

function summarize(us) {
  const sorted = [...us].sort((a, b) => a - b);
  const mean = us.reduce((a, b) => a + b, 0) / us.length;
  return { meanUs: round1(mean), p50Us: round1(pct(sorted, 0.5)), p99Us: round1(pct(sorted, 0.99)), maxUs: round1(sorted[sorted.length - 1]) };
}

function parseArgs(argv) {
  const opts = { decisions: 3000, json: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') opts.json = true;
    else if (argv[i] === '--decisions') opts.decisions = Math.max(1, Math.floor(Number(argv[++i])));
  }
  if (!Number.isFinite(opts.decisions)) throw new Error('--decisions erwartet eine Zahl');
  return opts;
}

function run({ decisions = 3000 } = {}) {
  const models = loadModels();
  const rng = mulberry32(1);
  const players = [1, 2, 3, 4].map((id) => ({ id, name: `Bot ${id}`, colorIndex: id - 1, team: null, kind: 'bot', level: 'soldier' }));
  const game = new Game({
    players, settings: { mode: 'ffa', winType: 'time', kills: 0, minutes: 600 }, rng: mulberry32(1),
    broadcast() {}, sendState() {}, onEnd() {},
  });
  for (const p of players) {
    game.addController(new BotController({
      tankId: p.id, policyFactory: (getStats) => createPolicy('soldier', { models, rng, getStats }), decideEvery: C.BOT_DECIDE_EVERY,
    }));
  }
  const stats = () => ({ botKills: 0, botDeaths: 0, humanKills: 0, humanDeaths: 0 });
  const subjects = [];
  for (const [name, level] of POLICIES) {
    if (level !== 'soldier' && level !== 'adaptive' && !models[level]) continue;
    subjects.push({ name, policy: createPolicy(level, { models, rng: mulberry32(2), getStats: stats }), us: [] });
  }
  const featuresUs = [];
  const need = WARMUP + decisions;
  const maxTicks = need * SAMPLE_EVERY * 4 + 600;
  let taken = 0;
  let cycle = 0;
  for (let tick = 0; tick < maxTicks && taken < need && !game.ended; tick++) {
    game.step(1 / C.TICK_RATE);
    if (tick % SAMPLE_EVERY !== 0) continue;
    const tank = game.tanks.get(1 + (cycle++ % players.length));
    if (!tank || !tank.alive) continue;
    const keep = taken >= WARMUP;
    taken++;
    const t0 = nowNs();
    const view = buildView(game, tank.id);
    extractFeatures(view, tank.input);
    const t1 = nowNs();
    if (keep) featuresUs.push(Number(t1 - t0) / 1000);
    for (const s of subjects) {
      const a = nowNs();
      const v = buildView(game, tank.id);
      const f = extractFeatures(v, tank.input);
      s.policy.decide(v, f, game.rng, { explain: false });
      const b = nowNs();
      if (keep) s.us.push(Number(b - a) / 1000);
    }
  }
  const policies = {};
  for (const s of subjects) if (s.us.length) policies[s.name] = summarize(s.us);
  return {
    decisions: featuresUs.length, budgetMs: BUDGET_MS, tickMs: Math.round(1000 / C.TICK_RATE * 100) / 100,
    policies, featuresMeanUs: round1(featuresUs.reduce((a, b) => a + b, 0) / Math.max(1, featuresUs.length)),
  };
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  const out = run(opts);
  if (opts.json) console.log(JSON.stringify(out));
  else {
    console.log(`Inferenzzeit je Entscheidung (${out.decisions} Entscheidungen, Budget ${out.budgetMs} ms, Tick ${out.tickMs} ms)`);
    for (const [name, s] of Object.entries(out.policies)) {
      console.log(`  ${name.padEnd(9)} Mittel ${s.meanUs} us, p50 ${s.p50Us} us, p99 ${s.p99Us} us, max ${s.maxUs} us`);
    }
    console.log(`  Merkmale (buildView + extractFeatures) im Mittel ${out.featuresMeanUs} us`);
  }
}

module.exports = { run };
