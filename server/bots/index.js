/**
 * Bot module entry point: one factory for every bot type.
 *
 * Contract for a bot ("controller"):
 *   decide(game, tank) -> input bits (same bit mask as a human keyboard, see constants.js)
 * The game calls decide() once per simulation tick for every bot tank, so
 * bots can never do anything a human player could not do.
 */
'use strict';
const { RuleBot, DIFFICULTY } = require('./ruleBot');
const { RandomBot } = require('./randomBot');
const { MLBot, loadModel } = require('./mlBot');

const BOT_KINDS = ['rule', 'ml', 'random'];

function createBot(kind, opts = {}) {
  switch (kind) {
    case 'rule': return new RuleBot(opts);
    case 'ml': return new MLBot(opts);
    case 'random': return new RandomBot(opts);
    default: throw new Error(`Unknown bot kind: ${kind}`);
  }
}

/** True if a trained ML model is available (the lobby only offers the AI bot then). */
function mlAvailable() {
  try { return !!loadModel(); } catch (e) { return false; }
}

module.exports = { createBot, mlAvailable, BOT_KINDS, DIFFICULTY };
