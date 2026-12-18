/** Minen: Ablegen, Scharfschalten, Auslösen, Verfall. */
const C = require('../constants');
const { r1 } = require('./util');
const { hitTank } = require('./bullets');

/** Legt eine Mine hinter den Panzer (verbraucht die Feuer-Abklingzeit, kein Schuss). */
function dropMine(game, tank) {
  const t = game.time;
  const rapid = t < tank.rapidUntil;
  if (t - tank.lastShot < (rapid ? C.RAPID_COOLDOWN : C.FIRE_COOLDOWN)) return;
  tank.lastShot = t;
  tank.mines--;
  game.mines.push({
    id: game.nextMineId++,
    owner: tank.id,
    team: tank.team,
    x: tank.x - Math.cos(tank.angle) * C.BARREL_LENGTH,
    y: tank.y - Math.sin(tank.angle) * C.BARREL_LENGTH,
    born: t,
  });
}

function updateMines(game) {
  const t = game.time;
  const trig = C.TANK_RADIUS + C.MINE_RADIUS;
  const keep = [];
  for (const m of game.mines) {
    if (t - m.born > C.MINE_LIFETIME) continue;
    let used = false;
    if (t - m.born >= C.MINE_ARM_TIME && !game.ended) {
      const owner = game.tanks.get(m.owner);
      for (const tank of game.tanks.values()) {
        if (!tank.connected || !tank.alive || tank.id === m.owner) continue;
        if (!game.mode.canDamage(game, owner, tank)) continue;
        if (Math.hypot(tank.x - m.x, tank.y - m.y) >= trig) continue;
        game.events.push(['mine', m.owner, r1(m.x), r1(m.y)]);
        hitTank(game, tank, { x: m.x, y: m.y, owner: m.owner });
        used = true;
        break;
      }
    }
    if (!used) keep.push(m);
  }
  game.mines = keep;
}

module.exports = { dropMine, updateMines };
