/** Schwierigkeitsstufen und Policy-Fabrik. */
const C = require('../constants');
const { createRulesPolicy } = require('./policies/rules');

// Gegenüber dem Plan nachjustiert (Duelltest): eine Drehung ist mit 6 Ticks gröber (0,31 rad) als die Plan-Toleranzen.
const LEVELS = {
  rookie: { reactionMs: 500, aimNoise: 0.35, fireMaxError: 0.2, bounceShots: false, dodge: false, powerupChance: 0.5 },
  soldier: { reactionMs: 120, aimNoise: 0.05, fireMaxError: 0.22, bounceShots: true, dodge: true, powerupChance: 1 },
};

function createPolicy(level, opts = {}) {
  if (LEVELS[level]) return createRulesPolicy(LEVELS[level]);
  if (C.BOT_LEVELS.includes(level)) throw new Error('level not available');
  throw new Error(`unknown level: ${level}`);
}

/** Verfügbare Stufen; geladene Modelle (ab Task 10) schalten weitere frei. */
function availableLevels(models = {}) { // eslint-disable-line no-unused-vars
  return ['rookie', 'soldier'];
}

module.exports = { LEVELS, createPolicy, availableLevels };
