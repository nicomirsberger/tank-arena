/**
 * Perception helpers shared by all bots.
 *
 * Everything a bot "knows" about the world is computed here from the
 * authoritative game state: line of sight, wall distances (ray casts),
 * grid path finding (BFS) and the nearest threats / targets.
 * Pure functions, no side effects -> easy to unit-test.
 */
'use strict';
const C = require('../constants');

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Is the cell (cx, cy) a wall or outside the arena? */
function isBlockedCell(grid, cx, cy) {
  if (cx < 0 || cy < 0 || cx >= C.COLS || cy >= C.ROWS) return true;
  return !!grid[cy][cx];
}

/**
 * Distance from (x, y) along `angle` until a wall or the arena border is hit.
 * Uses a DDA grid traversal (exact for axis-aligned grid walls).
 */
function rayDistance(grid, x, y, angle, maxDist = 2000) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let cx = Math.floor(x / C.CELL);
  let cy = Math.floor(y / C.CELL);
  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(C.CELL / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(C.CELL / dy) : Infinity;
  let tMaxX = dx !== 0 ? ((dx > 0 ? (cx + 1) * C.CELL - x : x - cx * C.CELL) / Math.abs(dx)) : Infinity;
  let tMaxY = dy !== 0 ? ((dy > 0 ? (cy + 1) * C.CELL - y : y - cy * C.CELL) / Math.abs(dy)) : Infinity;
  let t = 0;
  while (t < maxDist) {
    if (tMaxX < tMaxY) { t = tMaxX; tMaxX += tDeltaX; cx += stepX; } else { t = tMaxY; tMaxY += tDeltaY; cy += stepY; }
    if (isBlockedCell(grid, cx, cy)) return Math.min(t, maxDist);
  }
  return maxDist;
}

/** Free straight line between two points (bullet-width corridor approximated by 3 rays). */
function hasLineOfSight(grid, ax, ay, bx, by, halfWidth = C.BULLET_RADIUS) {
  const dist = Math.hypot(bx - ax, by - ay);
  if (dist < 1) return true;
  const ang = Math.atan2(by - ay, bx - ax);
  const nx = -Math.sin(ang) * halfWidth;
  const ny = Math.cos(ang) * halfWidth;
  for (const s of [0, 1, -1]) {
    if (rayDistance(grid, ax + nx * s, ay + ny * s, ang, dist + 1) < dist) return false;
  }
  return true;
}

/**
 * Breadth-first search on the cell grid (8-neighbourhood without corner cutting).
 * Returns the list of cell centres from start to goal (excluding the start), or null.
 */
function findPath(grid, sx, sy, gx, gy) {
  const s = [Math.floor(sx / C.CELL), Math.floor(sy / C.CELL)];
  const g = [Math.floor(gx / C.CELL), Math.floor(gy / C.CELL)];
  if (isBlockedCell(grid, g[0], g[1])) return null;
  const key = (x, y) => y * C.COLS + x;
  const prev = new Int32Array(C.COLS * C.ROWS).fill(-2);
  const queue = [s];
  prev[key(s[0], s[1])] = -1;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  let found = false;
  for (let qi = 0; qi < queue.length; qi++) {
    const [x, y] = queue[qi];
    if (x === g[0] && y === g[1]) { found = true; break; }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (isBlockedCell(grid, nx, ny) || prev[key(nx, ny)] !== -2) continue;
      // no diagonal corner cutting (tanks are almost one cell wide)
      if (dx && dy && (isBlockedCell(grid, x + dx, y) || isBlockedCell(grid, x, y + dy))) continue;
      prev[key(nx, ny)] = key(x, y);
      queue.push([nx, ny]);
    }
  }
  if (!found) return null;
  const path = [];
  let k = key(g[0], g[1]);
  const startKey = key(s[0], s[1]);
  while (k !== startKey && k >= 0) {
    path.push({ x: (k % C.COLS) * C.CELL + C.CELL / 2, y: Math.floor(k / C.COLS) * C.CELL + C.CELL / 2 });
    k = prev[k];
  }
  return path.reverse();
}

/** Is `other` an opponent of `tank` in the current game mode? */
function isEnemy(game, tank, other) {
  if (other === tank || !other.connected || !other.alive) return false;
  if (game.settings.mode === 'teams') return other.team !== tank.team;
  return true;
}

function nearestEnemy(game, tank) {
  let best = null;
  let bestD = Infinity;
  for (const o of game.tanks.values()) {
    if (!isEnemy(game, tank, o)) continue;
    const d = Math.hypot(o.x - tank.x, o.y - tank.y);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best ? { tank: best, dist: bestD } : null;
}

/**
 * Most dangerous bullet: the one that will pass closest to the tank within ~1 s.
 * Returns { bullet, time, missDist } or null.
 */
function mostDangerousBullet(game, tank, horizon = 1.0) {
  let best = null;
  const teams = game.settings.mode === 'teams';
  for (const b of game.bullets) {
    if (b.owner === tank.id && b.bounces === 0) continue;
    if (teams && b.owner !== tank.id && b.team === tank.team) continue;
    const rx = tank.x - b.x;
    const ry = tank.y - b.y;
    const v2 = b.vx * b.vx + b.vy * b.vy;
    const tc = Math.max(0, Math.min(horizon, (rx * b.vx + ry * b.vy) / v2));
    const px = b.x + b.vx * tc - tank.x;
    const py = b.y + b.vy * tc - tank.y;
    const miss = Math.hypot(px, py);
    if (miss > C.TANK_RADIUS * 3) continue;
    const score = miss + tc * 100;
    if (!best || score < best.score) best = { bullet: b, time: tc, missDist: miss, score };
  }
  return best;
}

function nearestPowerup(game, tank) {
  let best = null;
  let bestD = Infinity;
  for (const p of game.powerups) {
    const d = Math.hypot(p.x - tank.x, p.y - tank.y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best ? { powerup: best, dist: bestD } : null;
}

function canFire(game, tank) {
  const t = game.time;
  const rapid = t < tank.rapidUntil;
  if (t - tank.lastShot < (rapid ? C.RAPID_COOLDOWN : C.FIRE_COOLDOWN)) return false;
  let own = 0;
  for (const b of game.bullets) if (b.owner === tank.id) own++;
  return own < (rapid ? C.RAPID_MAX_BULLETS : C.MAX_BULLETS);
}

module.exports = {
  normalizeAngle, isBlockedCell, rayDistance, hasLineOfSight, findPath,
  isEnemy, nearestEnemy, mostDangerousBullet, nearestPowerup, canFire,
};
