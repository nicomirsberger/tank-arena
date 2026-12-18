/** Baut den Controller für einen Bot-Panzer (Stufe aus tank.level) – gemeinsam für Lobby und Wellen. */
const C = require('../constants');
const { BotController } = require('./BotController');
const { createPolicy } = require('./levels');

/** Eine nicht verfügbare oder defekte Stufe fällt auf Soldat zurück – nie ein Absturz mitten in der Partie. */
function createBotController(game, tank, rng) {
  const policyFactory = (getStats) => {
    try {
      return createPolicy(tank.level, { models: game.models, rng, getStats });
    } catch (err) {
      console.warn(`Stufe "${tank.level}" nicht verfügbar – Bot spielt als Soldat.`);
      return createPolicy('soldier', { models: game.models, rng });
    }
  };
  return new BotController({ tankId: tank.id, policyFactory, decideEvery: C.BOT_DECIDE_EVERY });
}

module.exports = { createBotController };
