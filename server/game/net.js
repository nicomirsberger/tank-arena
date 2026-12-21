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
      mineRadius: C.MINE_RADIUS,
      cloakDuration: C.CLOAK_DURATION,
      tickRate: C.TICK_RATE,
      survivalLives: C.SURVIVAL_LIVES,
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

/**
 * Zustandsnachricht für einen Betrachter. viewerId null = allwissend (Tests, Aufzeichnung);
 * sonst fehlen getarnte Gegner, und fremde Minen erscheinen nur in der Nähe als Flimmern.
 */
function stateFor(game, viewerId) {
  const t = game.time;
  const all = viewerId === null || viewerId === undefined;
  const viewer = all ? null : game.tanks.get(viewerId);
  const teamed = !!viewer && viewer.team !== null && viewer.team !== undefined;
  const friendly = (owner, team) => all || owner === viewerId || (teamed && team === viewer.team);
  const p = [];
  for (const tk of game.tanks.values()) {
    if (!tk.connected) continue;
    const mine = friendly(tk.id, tk.team);
    const cloaked = tk.alive && t < tk.cloakUntil && t >= tk.revealedUntil;
    if (cloaked && !mine) continue;
    const flags = (tk.alive ? 1 : 0) | (t < tk.protectedUntil ? 2 : 0) | (tk.moving && tk.alive ? 4 : 0) | (cloaked ? 8 : 0);
    p.push([
      tk.id, r1(tk.x), r1(tk.y), r3(tk.angle), flags,
      tk.alive ? 0 : r1(Math.max(0, tk.respawnAt - t)),
      r1(Math.max(0, tk.shieldUntil - t)),
      r1(Math.max(0, tk.rapidUntil - t)),
      r1(Math.max(0, tk.speedUntil - t)),
      r1(Math.max(0, tk.ricochetUntil - t)),
      mine ? r1(Math.max(0, tk.cloakUntil - t)) : 0,
      mine ? tk.mines : 0,
    ]);
  }
  const m = [];
  const vAlive = !!viewer && viewer.alive;
  for (const mn of game.mines) {
    if (friendly(mn.owner, mn.team)) m.push([mn.id, r1(mn.x), r1(mn.y), 1]);
    else if (vAlive && Math.hypot(mn.x - viewer.x, mn.y - viewer.y) <= C.MINE_SHIMMER_DIST) m.push([mn.id, r1(mn.x), r1(mn.y), 2]);
  }
  const msg = {
    t: 's',
    st: Math.round(t * 1000),
    tl: game.timeLimit !== null ? r1(Math.max(0, game.timeLimit - t)) : null,
    p,
    b: game.bullets.map((b) => [b.id, r1(b.x), r1(b.y), b.colorIndex]),
    u: game.powerups.map((u) => [u.id, u.x, u.y, C.POWERUP_TYPES.indexOf(u.type)]),
    m,
    ev: game.events,
  };
  if (game.sv) {
    msg.sv = { wave: game.sv.wave, lives: game.sv.lives, nextIn: game.sv.breakUntil === null ? 0 : r1(Math.max(0, game.sv.breakUntil - t)) };
  }
  if (game.brainEnabled) {
    // Bot-Gehirn: [Bot-Id, Aktion, Sicherheit (-1 = keine Wahrscheinlichkeiten), Bezeichnung, Top-3-Einflussgruppen [[Gruppe, Anteil]] ([] ohne Modell)]
    // Nur Bots, die der Betrachter auch sieht (getarnte Gegner fehlen wie in `p`)
    const visible = new Set(p.map((e) => e[0]));
    msg.br = [];
    for (const c of game.controllers) {
      if (!c.last || !visible.has(c.tankId)) continue;
      const { action, probs, label, explain } = c.last;
      const conf = probs && probs[action] !== undefined ? Math.round(probs[action] * 100) / 100 : -1;
      msg.br.push([c.tankId, action, conf, label, explain || []]);
    }
  }
  return msg;
}

module.exports = { startMessage, scoresMessage, stateFor };
