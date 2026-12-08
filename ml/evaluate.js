/**
 * CRISP-DM phase "Evaluation" (online): bots play real matches against each
 * other in the headless simulation. Offline metrics (F1) only say how well the
 * model imitates the expert; this tournament measures what actually matters:
 * does the bot win?
 *
 * Usage: node ml/evaluate.js [--matches 100] [--out ml/results/evaluation.json] [--model ml/models/model.json]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { runMatch } = require('../server/sim');
const { loadModel } = require('../server/bots/mlBot');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const N = Number(arg('matches', 100));
const OUT = arg('out', path.join(__dirname, 'results', 'evaluation.json'));
const MODEL = arg('model', null);
const SEED0 = 900000; // seeds never used for training data

const model = MODEL ? loadModel(path.resolve(MODEL)) : loadModel();
const contestants = {
  random: { kind: 'random' },
  rule_easy: { kind: 'rule', opts: { difficulty: 'easy' } },
  rule_medium: { kind: 'rule', opts: { difficulty: 'medium' } },
  rule_hard: { kind: 'rule', opts: { difficulty: 'hard' } },
  ml: { kind: 'ml', opts: { model } },
};
const PAIRINGS = [
  ['rule_hard', 'random'],
  ['ml', 'random'],
  ['ml', 'rule_easy'],
  ['ml', 'rule_medium'],
  ['ml', 'rule_hard'],
  ['rule_hard', 'rule_medium'],
];

function duel(a, b, seed) {
  const stats = { 1: { shots: 0, kills: 0, deaths: 0, selfKills: 0 }, 2: { shots: 0, kills: 0, deaths: 0, selfKills: 0 } };
  // alternate sides so spawn positions do not favour one bot
  const swap = seed % 2 === 1;
  const bots = swap ? [contestants[b], contestants[a]] : [contestants[a], contestants[b]];
  const idA = swap ? 2 : 1;
  const { result, timedOut } = runMatch({
    bots, seed, settings: { mode: 'ffa', winType: 'kills', kills: 5 }, maxSeconds: 180,
    onMessage: (msg) => {
      if (msg.t !== 's') return;
      for (const ev of msg.ev) {
        if (ev[0] === 'shot') stats[ev[1]].shots++;
        if (ev[0] === 'kill') {
          stats[ev[2]].deaths++;
          if (ev[1] === ev[2]) stats[ev[1]].selfKills++;
          else if (ev[1]) stats[ev[1]].kills++;
        }
      }
    },
  });
  const winnerId = result.winner.type === 'player' ? result.winner.id : 0;
  return {
    outcome: winnerId === 0 ? 'draw' : winnerId === idA ? 'A' : 'B',
    A: stats[idA], B: stats[3 - idA], duration: result.duration, timedOut,
  };
}

const report = { matchesPerPairing: N, settings: 'duel, first to 5 kills, max 180 s', pairings: [] };
const t0 = Date.now();
for (const [a, b] of PAIRINGS) {
  const agg = { A: { shots: 0, kills: 0, deaths: 0, selfKills: 0 }, B: { shots: 0, kills: 0, deaths: 0, selfKills: 0 } };
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let dur = 0;
  for (let i = 0; i < N; i++) {
    const r = duel(a, b, SEED0 + i);
    if (r.outcome === 'A') wins++; else if (r.outcome === 'B') losses++; else draws++;
    for (const side of ['A', 'B']) for (const k in agg[side]) agg[side][k] += r[side][k];
    dur += r.duration;
  }
  const acc = (s) => (s.shots ? +(s.kills / s.shots).toFixed(3) : 0);
  const row = {
    a, b, winRateA: +(wins / N).toFixed(3), wins, losses, draws,
    killsPerMatchA: +(agg.A.kills / N).toFixed(2), killsPerMatchB: +(agg.B.kills / N).toFixed(2),
    kdA: +(agg.A.kills / Math.max(1, agg.A.deaths)).toFixed(2),
    hitRateA: acc(agg.A), hitRateB: acc(agg.B),
    selfKillsA: agg.A.selfKills, avgDurationS: +(dur / N).toFixed(1),
  };
  report.pairings.push(row);
  console.log(`${a.padEnd(12)} vs ${b.padEnd(12)} win ${(row.winRateA * 100).toFixed(0).padStart(3)}%  (W${wins}/L${losses}/D${draws})  K/D ${row.kdA}  hit ${row.hitRateA}  self-kills ${row.selfKillsA}  avg ${row.avgDurationS}s`);
}
report.runtimeSeconds = +((Date.now() - t0) / 1000).toFixed(1);
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(`Saved ${path.relative(process.cwd(), OUT)} (${report.runtimeSeconds} s)`);
