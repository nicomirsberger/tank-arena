/** Schüsse: Abfeuern, Flug mit Abprall, Treffer und Abschuss. */
const C = require('../constants');
const { r1, r3, circleRect } = require('./util');

function tryFire(game, tank) {
  const t = game.time;
  const rapid = t < tank.rapidUntil;
  const cooldown = rapid ? C.RAPID_COOLDOWN : C.FIRE_COOLDOWN;
  const max = rapid ? C.RAPID_MAX_BULLETS : C.MAX_BULLETS;
  if (t - tank.lastShot < cooldown) return;
  let own = 0;
  for (const b of game.bullets) if (b.owner === tank.id) own++;
  if (own >= max) return;
  tank.lastShot = t;

  const cos = Math.cos(tank.angle);
  const sin = Math.sin(tank.angle);
  const bx = tank.x + cos * (C.BARREL_LENGTH - 2);
  const by = tank.y + sin * (C.BARREL_LENGTH - 2);
  // Rohr steckt in der Wand: Schuss verpufft
  const midX = tank.x + cos * C.TANK_RADIUS;
  const midY = tank.y + sin * C.TANK_RADIUS;
  if (bulletBlocked(game, bx, by) || bulletBlocked(game, midX, midY)) {
    game.events.push(['fizzle', r1(bx), r1(by)]);
    return;
  }
  const bullet = {
    id: game.nextBulletId++,
    owner: tank.id,
    team: tank.team,
    colorIndex: tank.colorIndex,
    x: bx,
    y: by,
    vx: cos * C.BULLET_SPEED,
    vy: sin * C.BULLET_SPEED,
    born: t,
    bounces: 0,
    maxBounces: t < tank.ricochetUntil ? C.RICOCHET_BOUNCES : C.BULLET_MAX_BOUNCES,
  };
  game.bullets.push(bullet);
  if (t < tank.cloakUntil) tank.revealedUntil = t + C.CLOAK_REVEAL;
  game.events.push(['shot', tank.id, r1(bx), r1(by), r3(tank.angle)]);
  game.emit('shot', tank, bullet);
}

function bulletBlocked(game, x, y) {
  const r = C.BULLET_RADIUS;
  if (x < r || y < r || x > C.ARENA_W - r || y > C.ARENA_H - r) return true;
  for (const w of game.walls) if (circleRect(x, y, r, w)) return true;
  return false;
}

function updateBullets(game, dt) {
  const t = game.time;
  const SUB = 2; // Teilschritte gegen "Durchtunneln"
  const sdt = dt / SUB;
  const keep = [];
  const hitDist = C.TANK_RADIUS + C.BULLET_RADIUS;

  for (const b of game.bullets) {
    if (t - b.born > C.BULLET_LIFETIME) {
      game.events.push(['fizzle', r1(b.x), r1(b.y)]);
      continue;
    }
    let dead = false;
    for (let s = 0; s < SUB && !dead; s++) {
      let bounced = false;
      b.x += b.vx * sdt;
      if (bulletBlocked(game, b.x, b.y)) { b.x -= b.vx * sdt; b.vx = -b.vx; bounced = true; }
      b.y += b.vy * sdt;
      if (bulletBlocked(game, b.x, b.y)) { b.y -= b.vy * sdt; b.vy = -b.vy; bounced = true; }
      if (bounced) {
        b.bounces++;
        if (b.bounces > (b.maxBounces ?? C.BULLET_MAX_BOUNCES)) {
          game.events.push(['fizzle', r1(b.x), r1(b.y)]);
          dead = true;
          break;
        }
        game.events.push(['bounce', r1(b.x), r1(b.y), b.colorIndex]);
      }
      // Treffer prüfen
      const shooter = game.tanks.get(b.owner);
      for (const tank of game.tanks.values()) {
        if (!tank.connected || !tank.alive) continue;
        if (tank.id === b.owner && b.bounces === 0) continue; // eigene Kugel erst nach Abprall gefährlich
        if (tank.id !== b.owner && !game.mode.canDamage(game, shooter, tank)) continue; // z. B. kein Friendly Fire
        const dx = tank.x - b.x;
        const dy = tank.y - b.y;
        if (dx * dx + dy * dy < hitDist * hitDist) {
          hitTank(game, tank, b);
          dead = true;
          break;
        }
      }
      if (game.ended) return;
    }
    if (!dead) keep.push(b);
  }
  game.bullets = keep;
}

function hitTank(game, tank, bullet) {
  const t = game.time;
  if (t < tank.protectedUntil) {
    game.events.push(['deflect', tank.id, r1(bullet.x), r1(bullet.y)]);
    game.emit('hit', tank, bullet, 'deflect');
    return;
  }
  if (t < tank.shieldUntil) {
    tank.shieldUntil = 0;
    game.events.push(['shield', tank.id, r1(tank.x), r1(tank.y)]);
    game.emit('hit', tank, bullet, 'shield');
    return;
  }
  game.emit('hit', tank, bullet, 'kill');
  kill(game, tank, game.tanks.get(bullet.owner));
}

function kill(game, victim, killer) {
  victim.alive = false;
  victim.deaths++;
  victim.respawnAt = game.time + C.RESPAWN_TIME;
  victim.shieldUntil = victim.rapidUntil = victim.speedUntil = 0;
  victim.ricochetUntil = victim.cloakUntil = victim.revealedUntil = 0;
  victim.mines = 0;
  victim.input &= ~C.KEY_FIRE;
  game.mode.onKill(game, victim, killer);
  game.events.push(['kill', killer ? killer.id : 0, victim.id, r1(victim.x), r1(victim.y)]);
  game.scoresDirty = true;
  game.emit('kill', victim, killer);
  game.checkEnd();
}

module.exports = { tryFire, bulletBlocked, updateBullets, hitTank, kill };
