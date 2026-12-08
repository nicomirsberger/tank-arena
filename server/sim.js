/**
 * Headless simulation: runs complete matches without network or browser,
 * as fast as the CPU allows (~100x real time). Used for
 *   - generating training data (ml/record.js),
 *   - evaluating bots against each other (ml/evaluate.js),
 *   - automated tests.
 */
'use strict';
const C = require('./constants');
const { Game } = require('./game');
const { createBot } = require('./bots');

/** Small deterministic PRNG so experiments are reproducible (same seed -> same match). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Runs one match between bots.
 * @param {object} o
 * @param {{kind:string, opts?:object, name?:string, team?:number}[]} o.bots
 * @param {object} [o.settings]  game settings (default: FFA, first to 5 kills)
 * @param {number} [o.seed]
 * @param {number} [o.maxSeconds] safety limit
 * @param {(game:Game, ctrls:Map)=>void} [o.onTick]
 * @param {(msg:object)=>void} [o.onMessage] receives every message the game would broadcast (events, scores)
 * @returns {{result:object, game:Game, timedOut:boolean}}
 */
function runMatch({ bots, settings = {}, seed = 1, maxSeconds = 180, onTick = null, onMessage = null }) {
  const rng = mulberry32(seed);
  const s = { mode: 'ffa', winType: 'kills', kills: 5, minutes: 3, ...settings };
  const players = bots.map((b, i) => ({
    id: i + 1, name: b.name || `${b.kind}-${i + 1}`, colorIndex: i % C.COLORS.length,
    team: s.mode === 'teams' ? (b.team !== undefined ? b.team : i % 2) : null,
  }));
  const controllers = new Map();
  bots.forEach((b, i) => controllers.set(i + 1, createBot(b.kind, { rng: mulberry32(seed * 31 + i), ...(b.opts || {}) })));
  let result = null;
  const game = new Game({
    players, settings: s, rng, controllers,
    broadcast: onMessage || (() => {}),
    onEnd: (r) => { result = r; },
    onTick: onTick ? (g) => onTick(g, controllers) : null,
  });
  const dt = 1 / C.TICK_RATE;
  const maxTicks = maxSeconds * C.TICK_RATE;
  for (let i = 0; i < maxTicks && !game.ended; i++) game.step(dt);
  let timedOut = false;
  if (!game.ended) { timedOut = true; game.finish('time'); }
  return { result, game, controllers, timedOut };
}

module.exports = { runMatch, mulberry32 };
