/** Panzer: Bewegung, Wandkollision, Abstoßen, Start- und Respawn-Positionen. */
const C = require('../constants');
const { r1, clamp, normalizeAngle } = require('./util');
const { tryFire } = require('./bullets');
const { dropMine } = require('./mines');

function updateTank(game, tank, dt) {
  const k = tank.input;
  const t = game.time;
  const fast = t < tank.speedUntil;
  const mult = fast ? C.SPEED_FACTOR : 1;

  const turn = ((k & C.KEY_RIGHT) ? 1 : 0) - ((k & C.KEY_LEFT) ? 1 : 0);
  const move = ((k & C.KEY_UP) ? 1 : 0) - ((k & C.KEY_DOWN) ? 1 : 0);
  if (turn) tank.angle = normalizeAngle(tank.angle + turn * C.TANK_TURN_SPEED * (fast ? 1.2 : 1) * dt);
  if (move) {
    const speed = (move > 0 ? C.TANK_SPEED : C.TANK_SPEED * C.TANK_REVERSE_FACTOR) * mult * move;
    tank.x += Math.cos(tank.angle) * speed * dt;
    tank.y += Math.sin(tank.angle) * speed * dt;
    collideWalls(game, tank);
  }
  tank.moving = move !== 0 || turn !== 0;
  if (k & C.KEY_FIRE) {
    if ((k & C.KEY_DOWN) && tank.mines > 0) dropMine(game, tank);
    else tryFire(game, tank);
  }
}

/** Schiebt einen Panzer aus Wänden und Arenarand heraus. */
function collideWalls(game, tank) {
  const R = C.TANK_RADIUS;
  for (let iter = 0; iter < 3; iter++) {
    let hit = false;
    for (const w of game.walls) {
      const cx = clamp(tank.x, w.x, w.x + w.w);
      const cy = clamp(tank.y, w.y, w.y + w.h);
      const dx = tank.x - cx;
      const dy = tank.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= R * R) continue;
      hit = true;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        tank.x += (dx / d) * (R - d);
        tank.y += (dy / d) * (R - d);
      } else {
        // Mittelpunkt im Rechteck: entlang der kürzesten Achse hinaus
        const left = tank.x - w.x;
        const right = w.x + w.w - tank.x;
        const top = tank.y - w.y;
        const bottom = w.y + w.h - tank.y;
        const m = Math.min(left, right, top, bottom);
        if (m === left) tank.x = w.x - R;
        else if (m === right) tank.x = w.x + w.w + R;
        else if (m === top) tank.y = w.y - R;
        else tank.y = w.y + w.h + R;
      }
    }
    tank.x = clamp(tank.x, R, C.ARENA_W - R);
    tank.y = clamp(tank.y, R, C.ARENA_H - R);
    if (!hit) break;
  }
}

/** Panzer schieben sich gegenseitig weg. */
function separateTanks(game) {
  const list = [...game.tanks.values()].filter((t) => t.connected && t.alive);
  const minD = C.TANK_RADIUS * 2;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d >= minD) continue;
      if (d < 1e-6) { dx = 1; dy = 0; d = 1; }
      const push = (minD - d) / 2;
      a.x -= (dx / d) * push;
      a.y -= (dy / d) * push;
      b.x += (dx / d) * push;
      b.y += (dy / d) * push;
      collideWalls(game, a);
      collideWalls(game, b);
    }
  }
}

function shuffled(game, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(game.rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Setzt einen Panzer auf einen Startpunkt, Blick zur Arenamitte, mit Spawnschutz. */
function placeTank(tank, s) {
  tank.x = s.x;
  tank.y = s.y;
  tank.angle = Math.atan2(C.ARENA_H / 2 - s.y, C.ARENA_W / 2 - s.x);
  tank.protectedUntil = C.SPAWN_PROTECTION;
}

/** Respawn am Startpunkt mit dem größten Abstand zu allen lebenden Panzern. */
function respawn(game, tank) {
  const others = [...game.tanks.values()].filter((o) => o !== tank && o.connected && o.alive);
  let best = game.map.spawns[0];
  let bestScore = -Infinity;
  for (const s of game.map.spawns) {
    let d = others.length ? Math.min(...others.map((o) => Math.hypot(o.x - s.x, o.y - s.y))) : 1e6;
    // Gegnerische Kugeln in der Nähe meiden
    for (const b of game.bullets) if (Math.hypot(b.x - s.x, b.y - s.y) < 120) d -= 200;
    d += game.rng() * 30; // etwas Zufall bei Gleichstand
    if (d > bestScore) { bestScore = d; best = s; }
  }
  tank.x = best.x;
  tank.y = best.y;
  tank.angle = Math.atan2(C.ARENA_H / 2 - best.y, C.ARENA_W / 2 - best.x);
  tank.alive = true;
  tank.protectedUntil = game.time + C.SPAWN_PROTECTION;
  tank.shieldUntil = 0;
  tank.rapidUntil = 0;
  tank.speedUntil = 0;
  tank.ricochetUntil = tank.cloakUntil = tank.revealedUntil = 0;
  tank.mines = 0;
  tank.lastShot = game.time - 10;
  game.events.push(['spawn', tank.id, r1(tank.x), r1(tank.y)]);
  game.emit('spawn', tank);
}

module.exports = { updateTank, collideWalls, separateTanks, shuffled, placeTank, respawn };
