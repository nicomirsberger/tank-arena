/** Verbindet eine Policy mit einem Panzer: entscheidet alle `decideEvery` Ticks und setzt Eingabe-Bits. */
const { buildView } = require('./view');
const { extractFeatures } = require('./features');
const { actionToBits } = require('./actions');

const STATS_WINDOW = 60; // s

class BotController {
  /** @param {object} [opts.policyFactory] (getStats) => Policy; alternativ zu `policy` (Adaptiv braucht getStats) */
  constructor({ tankId, policy, policyFactory, decideEvery = 6 }) {
    this.tankId = tankId;
    this.kills = [];          // { t, killer, victim, killerHuman, victimHuman } der letzten 60 s
    this.listening = false;
    this.game = null;
    this.policy = policy || policyFactory(() => this.getStats());
    this.decideEvery = decideEvery;
    this.last = null;
  }

  /** Abschüsse und Tode (Bot = dieser Panzer, Mensch = Panzer mit kind 'human') der letzten 60 s Spielzeit. */
  getStats() {
    const stats = { botKills: 0, botDeaths: 0, humanKills: 0, humanDeaths: 0 };
    const now = this.game ? this.game.time : 0;
    this.kills = this.kills.filter((k) => now - k.t <= STATS_WINDOW);
    for (const k of this.kills) {
      if (k.killer === this.tankId) stats.botKills++;
      if (k.victim === this.tankId) stats.botDeaths++;
      if (k.killerHuman) stats.humanKills++;
      if (k.victimHuman) stats.humanDeaths++;
    }
    return stats;
  }

  listen(game) {
    this.listening = true;
    this.game = game;
    game.on('kill', (victim, killer) => {
      if (killer && killer.id === victim.id) return; // Selbsttreffer zählen nicht
      this.kills.push({
        t: game.time, killer: killer ? killer.id : 0, victim: victim.id,
        killerHuman: !!killer && killer.kind === 'human', victimHuman: victim.kind === 'human',
      });
    });
  }

  tick(game) {
    if (!this.listening) this.listen(game);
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
