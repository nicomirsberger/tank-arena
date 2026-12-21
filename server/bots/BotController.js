/** Verbindet eine Policy mit einem Panzer: entscheidet alle `decideEvery` Ticks und setzt Eingabe-Bits. */
const { buildView } = require('./view');
const { extractFeatures } = require('./features');
const { actionToBits } = require('./actions');

const STATS_WINDOW = 60; // s

class BotController {
  /** @param {object} [opts.policyFactory] (getStats) => Policy; alternativ zu `policy` (Adaptiv braucht getStats) */
  constructor({ tankId, policy, policyFactory, decideEvery = 6 }) {
    this.tankId = tankId;
    this.kills = [];          // { t, killer } der letzten 60 s (nur Duelle dieses Bots gegen Menschen)
    this.listening = false;
    this.game = null;
    this.policy = policy || policyFactory(() => this.getStats());
    this.decideEvery = decideEvery;
    this.last = null;
  }

  /**
   * Duell dieses Bots gegen Menschen in den letzten 60 s Spielzeit (Mensch = kind 'human'):
   * botKills = Mensch von diesem Bot getötet, humanKills = dieser Bot von einem Menschen getötet.
   * Abschüsse zwischen Menschen oder anderen Bots zählen nicht.
   */
  getStats() {
    const stats = { botKills: 0, botDeaths: 0, humanKills: 0, humanDeaths: 0 };
    this.prune();
    for (const k of this.kills) {
      if (k.killer === this.tankId) { stats.botKills++; stats.humanDeaths++; }
      else { stats.humanKills++; stats.botDeaths++; }
    }
    return stats;
  }

  prune() {
    const now = this.game ? this.game.time : 0;
    this.kills = this.kills.filter((k) => now - k.t <= STATS_WINDOW);
  }

  listen(game) {
    this.listening = true;
    this.game = game;
    game.on('kill', (victim, killer) => {
      if (!killer || killer.id === victim.id) return; // Selbsttreffer zählen nicht
      const botKilledHuman = killer.id === this.tankId && victim.kind === 'human';
      const humanKilledBot = victim.id === this.tankId && killer.kind === 'human';
      if (!botKilledHuman && !humanKilledBot) return;
      this.prune();
      this.kills.push({ t: game.time, killer: killer.id });
    });
  }

  tick(game) {
    if (!this.listening && this.policy.needsStats) this.listen(game);
    const tank = game.tanks.get(this.tankId);
    if (!tank) return;
    if (!tank.alive) {
      game.setInput(this.tankId, 0);
      return;
    }
    if (game.tickCount % this.decideEvery !== this.tankId % this.decideEvery) return;
    const view = buildView(game, this.tankId);
    const features = extractFeatures(view, tank.input); // tank.input = Bits der eigenen letzten Entscheidung
    // Erklärung (Gradient x Eingabe) nur, wenn jemand das Bot-Gehirn ansieht
    const { action, probs, label, explain } = this.policy.decide(view, features, game.rng, { explain: !!game.brainEnabled });
    this.last = { action, probs, label, explain: explain || [] };
    game.setInput(this.tankId, actionToBits(action));
  }
}

module.exports = { BotController };
