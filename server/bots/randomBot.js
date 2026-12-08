/**
 * Random baseline: presses random keys and keeps them for a short while.
 * Used as the lower bound in the evaluation ("is the AI better than chance?").
 */
'use strict';

class RandomBot {
  constructor({ rng = Math.random } = {}) {
    this.kind = 'random';
    this.rng = rng;
    this.bits = 0;
    this.until = 0;
  }

  decide(game) {
    if (game.time >= this.until) {
      this.bits = Math.floor(this.rng() * 32);
      this.until = game.time + 0.2 + this.rng() * 0.6;
    }
    return this.bits;
  }
}

module.exports = { RandomBot };
