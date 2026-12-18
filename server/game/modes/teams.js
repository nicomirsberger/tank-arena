/** Modus "Teams": zwei Teams, kein Friendly Fire, Teampunkte entscheiden. */
const C = require('../../constants');
const { shuffled, placeTank } = require('../tanks');
const { checkKillWin, teamScores } = require('../scoring');
const { connectedHumans } = require('../util');

module.exports = {
  name: 'teams',
  minHumans: 1,
  minPlayers: 4,

  setup() {},

  /** Teams starten auf gegenüberliegenden Seiten. */
  initialSpawn(game) {
    const spawns = game.map.spawns;
    const tanks = [...game.tanks.values()];
    const left = spawns.filter((s) => s.x < C.ARENA_W / 2);
    const right = spawns.filter((s) => s.x >= C.ARENA_W / 2);
    const sides = game.rng() < 0.5 ? [left, right] : [right, left];
    for (const team of [0, 1]) {
      const free = shuffled(game, sides[team]);
      tanks.filter((tk) => tk.team === team).forEach((tk, i) => placeTank(tk, free[i % free.length]));
    }
  },

  /** Kein Friendly Fire. */
  canDamage(game, shooter, victim) {
    return !(shooter && victim.id !== shooter.id && victim.team === shooter.team);
  },

  onKill(game, victim, killer) {
    if (killer && killer !== victim && killer.team !== victim.team) killer.kills++;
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
    const t0 = active.filter((x) => x.team === 0).length;
    const t1 = active.filter((x) => x.team === 1).length;
    return t0 === 0 || t1 === 0 || connectedHumans(game) === 0 ? 'players' : null;
  },

  decorateResult(game, result) {
    const s = teamScores(game);
    if (s[0] > s[1]) result.winner = { type: 'team', team: 0 };
    else if (s[1] > s[0]) result.winner = { type: 'team', team: 1 };
    else result.winner = { type: 'draw' };
  },
};
