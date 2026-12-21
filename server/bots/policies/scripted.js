/**
 * Einfache skriptgesteuerte Gegner für Generalisierungstests (nur im Headless-Runner, nicht in der Lobby).
 *  - camper: steht still, dreht sich zum nächsten sichtbaren Gegner und schießt bei freier Sichtlinie.
 *  - random: gleichverteilte Zufallsaktion aus den 18 Aktionen.
 */
const { normalizeAngle } = require('../../game/util');
const { hasLineOfSight } = require('../features');
const { ACTION_COUNT } = require('../actions');

const TURN_DEADZONE = 0.155;  // rad, wie bei den Regel-Bots
const FIRE_ERROR = 0.22;      // rad

const action = (turn, move, fire) => turn * 6 + move * 2 + (fire ? 1 : 0);

function createCamperPolicy() {
  return {
    name: 'camper',
    decide(view) {
      const me = view.self;
      let target = null;
      for (const e of view.enemies || []) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (!target || d < target.d) target = { e, d };
      }
      if (!target) return { action: 0, label: 'Camper' };
      const err = normalizeAngle(Math.atan2(target.e.y - me.y, target.e.x - me.x) - me.angle);
      const turn = Math.abs(err) < TURN_DEADZONE ? 0 : err > 0 ? 2 : 1;
      const fire = Math.abs(err) < FIRE_ERROR && me.cooldownReady && !target.e.protected
        && hasLineOfSight(view.walls, me.x, me.y, target.e.x, target.e.y);
      return { action: action(turn, 0, fire), label: 'Camper' };
    },
  };
}

function createRandomPolicy() {
  return {
    name: 'random',
    decide(view, features, rng) {
      return { action: Math.floor((rng ? rng() : Math.random()) * ACTION_COUNT), label: 'Zufall' };
    },
  };
}

const POLICIES = { camper: createCamperPolicy, random: createRandomPolicy };

function createScriptedPolicy(name) {
  if (!Object.prototype.hasOwnProperty.call(POLICIES, name)) throw new Error(`unknown scripted bot: ${name}`);
  return POLICIES[name]();
}

module.exports = { createScriptedPolicy };
