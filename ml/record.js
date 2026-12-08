/**
 * CRISP-DM phase "Data Understanding / Data Preparation" – data collection.
 *
 * Plays many headless matches and writes one row per recorded tick:
 *   meta columns | 31 features (observation.js) | 5 labels (keys pressed)
 *
 * Two modes:
 *   expert (default)  the rule-based bot (difficulty "hard") plays and is recorded
 *                     -> classic behaviour cloning dataset
 *   dagger            the current ML bot plays, but every visited state is
 *                     labelled with what the expert WOULD have pressed
 *                     (DAgger, Ross et al. 2011). Fixes "compounding errors":
 *                     the model also learns how to recover from its own mistakes.
 *
 * Usage:
 *   node ml/record.js [--matches 300] [--mode expert|dagger] [--out ml/data/expert.csv] [--seed 1]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('../server/constants');
const { runMatch, mulberry32 } = require('../server/sim');
const { observe, createMemory, FEATURE_NAMES } = require('../server/bots/observation');
const { RuleBot } = require('../server/bots/ruleBot');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
}

const MATCHES = Number(arg('matches', 300));
const MODE = arg('mode', 'expert');
const OUT = arg('out', path.join(__dirname, 'data', MODE === 'dagger' ? 'dagger.csv' : 'expert.csv'));
const SEED0 = Number(arg('seed', MODE === 'dagger' ? 100000 : 1));
const EVERY = 2; // record every 2nd tick (30 samples/s per tank)
const LABELS = ['key_left', 'key_right', 'key_up', 'key_down', 'key_fire'];
const OPPONENTS = [
  { kind: 'rule', opts: { difficulty: 'easy' } },
  { kind: 'rule', opts: { difficulty: 'medium' } },
  { kind: 'rule', opts: { difficulty: 'hard' } },
  { kind: 'random' },
];

const header = ['match', 'tank', 'time', 'mode', 'expert_state', ...FEATURE_NAMES, ...LABELS];
const out = fs.createWriteStream(OUT);
out.write(header.join(',') + '\n');

let rows = 0;
const started = Date.now();
for (let m = 0; m < MATCHES; m++) {
  const seed = SEED0 + m;
  // vary the setting: duel, 3-4 player free-for-all, 2v2 teams
  const variant = m % 4;
  const nOpp = variant === 0 ? 1 : variant === 3 ? 3 : 1 + (m % 3);
  const recorded = MODE === 'dagger' ? { kind: 'ml' } : { kind: 'rule', opts: { difficulty: 'hard' } };
  const bots = [recorded];
  for (let i = 0; i < nOpp; i++) bots.push(OPPONENTS[(m + i) % OPPONENTS.length]);
  const settings = variant === 3 ? { mode: 'teams', kills: 8 } : { mode: 'ffa', kills: 5 };
  if (variant === 3) bots.forEach((b, i) => { b.team = i % 2; });

  // In dagger mode a separate expert "shadows" the recorded tank to provide labels
  const shadow = new RuleBot({ difficulty: 'hard', rng: mulberry32(seed * 7 + 3) });
  shadow.p = { ...shadow.p, reaction: 1, aimNoise: 0 };
  const shadowMem = createMemory();

  runMatch({
    bots, settings, seed, maxSeconds: 150,
    onTick: (game, ctrls) => {
      if (game.tickCount % EVERY !== 0) return;
      const tank = game.tanks.get(1);
      if (!tank.alive) return;
      let features;
      let label;
      let state;
      if (MODE === 'dagger') {
        const o = observe(game, tank, shadowMem);
        features = o.features;
        shadow.bits = tank.input;
        label = shadow.compute(game, tank, o.ctx);
        state = shadow.state;
      } else {
        const ctrl = ctrls.get(1);
        // features exactly as the ML bot would see them (fresh path memory per tank)
        features = observe(game, tank, shadowMem).features;
        label = tank.input;
        state = ctrl.state;
      }
      const bits = [C.KEY_LEFT, C.KEY_RIGHT, C.KEY_UP, C.KEY_DOWN, C.KEY_FIRE].map((b) => ((label & b) ? 1 : 0));
      out.write([m, 1, game.time.toFixed(3), MODE, state, ...features.map((v) => +v.toFixed(4)), ...bits].join(',') + '\n');
      rows++;
    },
  });
  if ((m + 1) % 50 === 0) process.stdout.write(`  ${m + 1}/${MATCHES} matches, ${rows} rows\n`);
}
out.end(() => {
  console.log(`Wrote ${rows} rows from ${MATCHES} matches to ${path.relative(process.cwd(), OUT)} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
});
