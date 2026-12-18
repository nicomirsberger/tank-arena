/** Verbindet eine Policy mit einem Panzer: entscheidet alle `decideEvery` Ticks und setzt Eingabe-Bits. */
const { buildView } = require('./view');
const { extractFeatures } = require('./features');
const { actionToBits } = require('./actions');

class BotController {
  constructor({ tankId, policy, decideEvery = 6 }) {
    this.tankId = tankId;
    this.policy = policy;
    this.decideEvery = decideEvery;
    this.last = null;
  }

  tick(game) {
    const tank = game.tanks.get(this.tankId);
    if (!tank) return;
    if (!tank.alive) {
      game.setInput(this.tankId, 0);
      return;
    }
    if (game.tickCount % this.decideEvery !== this.tankId % this.decideEvery) return;
    const view = buildView(game, this.tankId);
    const features = extractFeatures(view);
    const { action, probs, label } = this.policy.decide(view, features, game.rng);
    this.last = { action, probs, label };
    game.setInput(this.tankId, actionToBits(action));
  }
}

module.exports = { BotController };
