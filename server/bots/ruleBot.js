/**
 * Rule-based bot (expert system / finite state machine).
 *
 * States, checked in priority order every decision step:
 *   EVADE   – a bullet will pass close by: turn sideways and drive away
 *   ATTACK  – enemy in line of sight: turn towards it, fire when aligned
 *   COLLECT – a power-up is close: drive to it
 *   HUNT    – otherwise follow the BFS path towards the nearest enemy
 * Plus an UNSTUCK reflex when the tank has not moved for a while.
 *
 * It is the baseline for the evaluation and the "teacher" that generates
 * the labelled training data for the machine-learning bot.
 */
'use strict';
const C = require('../constants');
const P = require('./perception');
const { observe, createMemory, nextWaypoint } = require('./observation');

const DIFFICULTY = {
  easy: { reaction: 14, aimTolerance: 0.16, aimNoise: 0.18, evade: 0.4 },
  medium: { reaction: 6, aimTolerance: 0.09, aimNoise: 0.07, evade: 0.8 },
  hard: { reaction: 2, aimTolerance: 0.05, aimNoise: 0.0, evade: 1.0 },
};

const { KEY_LEFT, KEY_RIGHT, KEY_UP, KEY_DOWN, KEY_FIRE } = C;

/** Bits that turn the tank towards relative angle `a` (dead zone `tol`). */
function steer(a, tol = 0.04) {
  if (a > tol) return KEY_RIGHT;
  if (a < -tol) return KEY_LEFT;
  return 0;
}

class RuleBot {
  constructor({ difficulty = 'medium', rng = Math.random } = {}) {
    this.kind = 'rule';
    this.difficulty = difficulty;
    this.p = DIFFICULTY[difficulty] || DIFFICULTY.medium;
    this.rng = rng;
    this.mem = createMemory();
    this.tick = 0;
    this.bits = 0;
    this.state = 'HUNT';
    this.lastPos = null;
    this.stuckSince = 0;
    this.unstuckUntil = 0;
    this.noise = 0;
  }

  /** Called by the game every tick. Returns the input bits. */
  decide(game, tank) {
    if (this.tick++ % this.p.reaction !== 0) return this.bits;
    this.bits = this.compute(game, tank, observe(game, tank, this.mem).ctx);
    return this.bits;
  }

  /**
   * Pure decision given a perception context. Exposed separately so the data
   * recorder can ask the expert for a label in any situation (DAgger).
   */
  compute(game, tank, ctx) {
    const t = game.time;
    const grid = game.map.grid;
    const rel = (x, y) => P.normalizeAngle(Math.atan2(y - tank.y, x - tank.x) - tank.angle);

    // --- UNSTUCK reflex
    if (this.lastPos && Math.hypot(tank.x - this.lastPos.x, tank.y - this.lastPos.y) < 0.5 && (this.bits & (KEY_UP | KEY_DOWN))) {
      if (!this.stuckSince) this.stuckSince = t;
      if (t - this.stuckSince > 0.6) { this.unstuckUntil = t + 0.45; this.stuckSince = 0; }
    } else {
      this.stuckSince = 0;
    }
    this.lastPos = { x: tank.x, y: tank.y };
    if (t < this.unstuckUntil) {
      this.state = 'UNSTUCK';
      return KEY_DOWN | (this.rng() < 0.5 ? KEY_LEFT : KEY_RIGHT);
    }

    // --- EVADE
    const d = ctx.danger;
    if (d && t >= tank.protectedUntil && d.missDist < C.TANK_RADIUS * 2 && d.time < 0.7 && this.rng() < this.p.evade) {
      this.state = 'EVADE';
      const bAng = Math.atan2(d.bullet.vy, d.bullet.vx);
      // two perpendicular escape headings, pick the one needing less turning
      const options = [bAng + Math.PI / 2, bAng - Math.PI / 2].map((h) => P.normalizeAngle(h - tank.angle));
      // a heading backwards can be driven in reverse
      let best = null;
      for (const a of options) {
        for (const [dir, ra] of [[1, a], [-1, P.normalizeAngle(a + Math.PI)]]) {
          const free = P.rayDistance(grid, tank.x, tank.y, tank.angle + (dir > 0 ? 0 : Math.PI) + ra, 120);
          const cost = Math.abs(ra) - free / 200;
          if (!best || cost < best.cost) best = { dir, ra, cost };
        }
      }
      return steer(best.ra, 0.2) | (best.dir > 0 ? KEY_UP : KEY_DOWN);
    }

    const e = ctx.enemy;
    // --- ATTACK
    if (e && ctx.los && e.dist < 750) {
      this.state = 'ATTACK';
      if (this.tick % 30 === 1) this.noise = (this.rng() * 2 - 1) * this.p.aimNoise;
      // lead the target a little if it is moving
      const a = rel(e.tank.x, e.tank.y) + this.noise;
      let bits = steer(a, 0.03);
      if (Math.abs(a) < this.p.aimTolerance && ctx.canFire && t >= tank.protectedUntil - 0.2) bits |= KEY_FIRE;
      const front = P.rayDistance(grid, tank.x, tank.y, tank.angle, 100);
      if (e.dist > 380 && Math.abs(a) < 0.5 && front > 45) bits |= KEY_UP;
      else if (e.dist < 160) bits |= KEY_DOWN;
      return bits;
    }

    // --- COLLECT power-up
    if (ctx.pu && ctx.pu.dist < 260) {
      this.state = 'COLLECT';
      const wp = nextWaypoint(game, tank, ctx.pu.powerup.x, ctx.pu.powerup.y, this.mem);
      return this.driveTo(tank, rel(wp.x, wp.y));
    }

    // --- HUNT along the BFS path
    if (e && ctx.wp) {
      this.state = 'HUNT';
      return this.driveTo(tank, rel(ctx.wp.x, ctx.wp.y));
    }
    this.state = 'IDLE';
    return 0;
  }

  driveTo(tank, a) {
    let bits = steer(a, 0.08);
    if (Math.abs(a) < 0.7) bits |= KEY_UP;
    return bits;
  }
}

module.exports = { RuleBot, DIFFICULTY };
