/**
 * Adaptive Stufe: wechselt während der Partie zwischen Rookie, Soldat, Spiegel und Elite,
 * abhängig vom Kampfverlauf der letzten 60 s (alle 30 s Spielzeit geprüft).
 */
const C = require('../../constants');

const LADDER = ['rookie', 'soldier', 'mirror', 'elite'];
const CHECK_EVERY = 30;   // s Spielzeit
const LEAD = 2;           // Vorsprung (Abschüsse), ab dem die Stufe wechselt

/**
 * @param {object} opts
 * @param {(level:string)=>object} opts.build   erzeugt die Policy einer Stufe
 * @param {string[]} opts.available             verfügbare Stufen (aus availableLevels)
 * @param {()=>{botKills:number,botDeaths:number,humanKills:number,humanDeaths:number}} opts.getStats
 */
function createAdaptivePolicy({ build, available, getStats }) {
  const ladder = LADDER.filter((l) => available.includes(l));
  let pos = Math.max(0, ladder.indexOf('soldier'));
  const cache = new Map();
  let nextCheck = CHECK_EVERY;
  const current = () => {
    const level = ladder[pos];
    if (!cache.has(level)) cache.set(level, build(level));
    return { level, policy: cache.get(level) };
  };
  return {
    name: 'adaptive',
    needsStats: true,   // BotController registriert dafür den Kill-Listener
    get level() { return ladder[pos]; },
    decide(view, features, rng, opts) {
      if (view.t >= nextCheck) {
        nextCheck = (Math.floor(view.t / CHECK_EVERY) + 1) * CHECK_EVERY;
        const s = getStats ? getStats() : null;
        if (s) {
          const lead = s.humanKills - s.botKills;
          if (lead >= LEAD) pos = Math.min(ladder.length - 1, pos + 1);
          else if (-lead >= LEAD) pos = Math.max(0, pos - 1);
        }
      }
      const { level, policy } = current();
      const out = policy.decide(view, features, rng, opts);
      return { ...out, label: `Adaptiv: ${C.BOT_LEVEL_LABELS[level]}` };
    },
  };
}

module.exports = { createAdaptivePolicy, LADDER };
