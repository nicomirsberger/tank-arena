/** Baut den Controller für einen Bot-Panzer (Stufe aus tank.level) – gemeinsam für Lobby und Wellen. */
const C = require('../constants');
const { BotController } = require('./BotController');
const { createPolicy } = require('./levels');

function createBotController(game, tank, rng) {
  const policy = createPolicy(tank.level, { models: game.models, rng });
  return new BotController({ tankId: tank.id, policy, decideEvery: C.BOT_DECIDE_EVERY });
}

module.exports = { createBotController };
