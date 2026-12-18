/** Power-ups: Erscheinen, Aufsammeln, Wirkung. */
const C = require('../constants');
const { r1 } = require('./util');

function updatePowerups(game) {
  const t = game.time;
  if (t >= game.nextPowerupAt) {
    game.nextPowerupAt = t + C.POWERUP_INTERVAL;
    if (game.powerups.length < C.POWERUP_MAX) spawnPowerup(game);
  }
  const pickDist = C.TANK_RADIUS + C.POWERUP_RADIUS;
  for (const tank of game.tanks.values()) {
    if (!tank.connected || !tank.alive) continue;
    for (let i = game.powerups.length - 1; i >= 0; i--) {
      const pu = game.powerups[i];
      if (Math.hypot(pu.x - tank.x, pu.y - tank.y) >= pickDist) continue;
      applyPowerup(game, tank, pu.type);
      game.powerups.splice(i, 1);
      game.events.push(['pick', tank.id, C.POWERUP_TYPES.indexOf(pu.type), r1(pu.x), r1(pu.y)]);
      game.emit('pick', tank, pu.type);
    }
  }
}

function applyPowerup(game, tank, type) {
  const until = game.time + C.POWERUP_DURATION;
  if (type === 'shield') tank.shieldUntil = until;
  else if (type === 'rapid') tank.rapidUntil = until;
  else if (type === 'speed') tank.speedUntil = until;
  else if (type === 'ricochet') tank.ricochetUntil = until;
  else if (type === 'mine') tank.mines += C.MINES_PER_PICKUP;
  else if (type === 'cloak') tank.cloakUntil = game.time + C.CLOAK_DURATION;
}

function spawnPowerup(game) {
  const tanks = [...game.tanks.values()].filter((tk) => tk.connected && tk.alive);
  const candidates = game.map.freeCells.filter((c) =>
    tanks.every((tk) => Math.hypot(tk.x - c.x, tk.y - c.y) > 150) &&
    game.powerups.every((p) => Math.hypot(p.x - c.x, p.y - c.y) > 200));
  const pool = candidates.length ? candidates : game.map.freeCells;
  const spot = pool[Math.floor(game.rng() * pool.length)];
  const type = C.POWERUP_TYPES[Math.floor(game.rng() * C.POWERUP_TYPES.length)];
  game.powerups.push({ id: game.nextPowerupId++, x: spot.x, y: spot.y, type });
}

module.exports = { updatePowerups, spawnPowerup, applyPowerup };
