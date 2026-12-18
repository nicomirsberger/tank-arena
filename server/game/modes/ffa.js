/** Modus "Jeder gegen jeden". */
const { shuffled, placeTank } = require('../tanks');
const { checkKillWin } = require('../scoring');
const { connectedHumans } = require('../util');

module.exports = {
  name: 'ffa',
  minHumans: 1,
  minPlayers: 2,

  setup() {},

  /** Startpositionen weit verteilt. */
  initialSpawn(game) {
    const tanks = [...game.tanks.values()];
    // Greedy: jeder nächste Startpunkt maximiert den Abstand zu den bereits gewählten
    const remaining = shuffled(game, game.map.spawns);
    const chosen = [remaining.shift()];
    while (remaining.length) {
      let best = 0;
      let bestDist = -1;
      remaining.forEach((s, i) => {
        const d = Math.min(...chosen.map((c) => Math.hypot(c.x - s.x, c.y - s.y)));
        if (d > bestDist) { bestDist = d; best = i; }
      });
      chosen.push(remaining.splice(best, 1)[0]);
    }
    shuffled(game, tanks).forEach((tk, i) => placeTank(tk, chosen[i % chosen.length]));
  },

  canDamage() { return true; },

  onKill(game, victim, killer) {
    if (killer && killer !== victim) killer.kills++;
  },

  shouldRespawn() { return true; },

  checkEnd(game) {
    const byKills = checkKillWin(game);
    if (byKills) return byKills;
    if (game.timeLimit !== null && game.time >= game.timeLimit) return 'time';
    return null;
  },

  onPlayerLeft(game) {
    const active = [...game.tanks.values()].filter((x) => x.connected);
    // Ohne Menschen läuft die Partie nicht weiter (Bots halten den Server nicht beschäftigt)
    return active.length < 2 || connectedHumans(game) === 0 ? 'players' : null;
  },

  decorateResult() {},
};
