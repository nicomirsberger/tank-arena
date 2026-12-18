/** Netzwerknachrichten: Start, Punkte, Zustand (siehe Format in Game.js). */
const C = require('../constants');
const { r1, r3 } = require('./util');
const { teamScores } = require('./scoring');

function startMessage(game) {
  return {
    t: 'start',
    arena: { w: C.ARENA_W, h: C.ARENA_H, cell: C.CELL },
    grid: game.map.grid.map((row) => row.join('')),
    spawns: game.map.spawns,
    mode: game.settings.mode,
    winType: game.settings.winType,
    target: game.settings.winType === 'kills' ? game.settings.kills : game.settings.minutes,
    players: [...game.tanks.values()].map((t) => ({ id: t.id, name: t.name, colorIndex: t.colorIndex, team: t.team, kind: t.kind })),
    colors: C.COLORS,
    teams: C.TEAMS,
    powerupTypes: C.POWERUP_TYPES,
    consts: {
      tankRadius: C.TANK_RADIUS,
      bulletRadius: C.BULLET_RADIUS,
      powerupDuration: C.POWERUP_DURATION,
      respawnTime: C.RESPAWN_TIME,
      tickRate: C.TICK_RATE,
    },
  };
}

function scoresMessage(game) {
  return {
    t: 'sc',
    p: [...game.tanks.values()].map((tk) => [tk.id, tk.kills, tk.deaths, tk.connected ? 1 : 0]),
    ts: teamScores(game),
  };
}

/** Zustandsnachricht für einen Betrachter (viewerId null = alle sehen dasselbe). */
function stateFor(game, viewerId) { // eslint-disable-line no-unused-vars
  const t = game.time;
  const p = [];
  for (const tk of game.tanks.values()) {
    if (!tk.connected) continue;
    const flags = (tk.alive ? 1 : 0) | (t < tk.protectedUntil ? 2 : 0) | (tk.moving && tk.alive ? 4 : 0);
    p.push([
      tk.id, r1(tk.x), r1(tk.y), r3(tk.angle), flags,
      tk.alive ? 0 : r1(Math.max(0, tk.respawnAt - t)),
      r1(Math.max(0, tk.shieldUntil - t)),
      r1(Math.max(0, tk.rapidUntil - t)),
      r1(Math.max(0, tk.speedUntil - t)),
    ]);
  }
  return {
    t: 's',
    st: Math.round(t * 1000),
    tl: game.timeLimit !== null ? r1(Math.max(0, game.timeLimit - t)) : null,
    p,
    b: game.bullets.map((b) => [b.id, r1(b.x), r1(b.y), b.colorIndex]),
    u: game.powerups.map((u) => [u.id, u.x, u.y, C.POWERUP_TYPES.indexOf(u.type)]),
    ev: game.events,
  };
}

module.exports = { startMessage, scoresMessage, stateFor };
