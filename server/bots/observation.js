/**
 * Feature extraction: turns the game state into a fixed-length numeric
 * vector from the point of view of one tank ("ego-centric").
 *
 * This is the interface between the game and the machine-learning model.
 * The same function is used when recording training data and when the
 * trained model plays, so training and inference always see identical features.
 *
 * All angles are relative to the tank's heading and encoded as sin/cos,
 * all distances are normalised to roughly [0, 1].
 */
'use strict';
const C = require('../constants');
const P = require('./perception');

const RAY_ANGLES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI];
const RAY_MAX = 500;

const FEATURE_NAMES = [
  'enemy_present', 'enemy_dist', 'enemy_sin', 'enemy_cos', 'enemy_los',
  'path_sin', 'path_cos', 'path_len',
  'ray_0', 'ray_45l', 'ray_45r', 'ray_90l', 'ray_90r', 'ray_135l', 'ray_135r', 'ray_180',
  'bullet_present', 'bullet_sin', 'bullet_cos', 'bullet_urgency', 'bullet_miss',
  'can_fire', 'spawn_protected', 'shield', 'rapid', 'speed',
  'powerup_present', 'powerup_sin', 'powerup_cos', 'powerup_dist',
  'enemy_aims_at_me',
];

/**
 * Per-bot cache so the (comparatively expensive) path search does not run every tick.
 */
function createMemory() {
  return { path: null, pathTarget: null, pathAt: -1 };
}

/** Returns the next waypoint towards (gx, gy), re-planning at most every 0.25 s. */
function nextWaypoint(game, tank, gx, gy, mem) {
  const stale = game.time - mem.pathAt > 0.25 || !mem.pathTarget ||
    Math.hypot(mem.pathTarget.x - gx, mem.pathTarget.y - gy) > C.CELL;
  if (stale) {
    mem.path = P.findPath(game.map.grid, tank.x, tank.y, gx, gy);
    mem.pathTarget = { x: gx, y: gy };
    mem.pathAt = game.time;
  }
  const path = mem.path;
  if (!path || !path.length) return { x: gx, y: gy, len: 0 };
  // Drop waypoints we already reached
  while (path.length > 1 && Math.hypot(path[0].x - tank.x, path[0].y - tank.y) < C.CELL * 0.6) path.shift();
  // Look one waypoint further ahead if it is directly visible (smoother driving)
  let wp = path[0];
  if (path.length > 1 && P.hasLineOfSight(game.map.grid, tank.x, tank.y, path[1].x, path[1].y, C.TANK_RADIUS * 0.8)) wp = path[1];
  return { x: wp.x, y: wp.y, len: path.length };
}

function rel(tank, x, y) {
  return P.normalizeAngle(Math.atan2(y - tank.y, x - tank.x) - tank.angle);
}

/**
 * @returns {{ features: number[], ctx: object }} feature vector + the raw
 *          perception (re-used by the rule-based bot so work is not done twice)
 */
function observe(game, tank, mem) {
  const grid = game.map.grid;
  const t = game.time;
  const f = [];

  const enemy = P.nearestEnemy(game, tank);
  let los = false;
  let wp = null;
  if (enemy) {
    const e = enemy.tank;
    const a = rel(tank, e.x, e.y);
    los = P.hasLineOfSight(grid, tank.x, tank.y, e.x, e.y);
    f.push(1, Math.min(enemy.dist / 1000, 2), Math.sin(a), Math.cos(a), los ? 1 : 0);
    wp = nextWaypoint(game, tank, e.x, e.y, mem);
    const pa = rel(tank, wp.x, wp.y);
    f.push(Math.sin(pa), Math.cos(pa), Math.min(wp.len / 40, 1));
  } else {
    f.push(0, 2, 0, 0, 0, 0, 0, 0);
  }

  for (const ra of RAY_ANGLES) f.push(P.rayDistance(grid, tank.x, tank.y, tank.angle + ra, RAY_MAX) / RAY_MAX);

  const danger = P.mostDangerousBullet(game, tank);
  if (danger) {
    const a = rel(tank, danger.bullet.x, danger.bullet.y);
    f.push(1, Math.sin(a), Math.cos(a), 1 - danger.time, Math.min(danger.missDist / (C.TANK_RADIUS * 3), 1));
  } else {
    f.push(0, 0, 0, 0, 1);
  }

  const fire = P.canFire(game, tank);
  f.push(fire ? 1 : 0, t < tank.protectedUntil ? 1 : 0, t < tank.shieldUntil ? 1 : 0,
    t < tank.rapidUntil ? 1 : 0, t < tank.speedUntil ? 1 : 0);

  const pu = P.nearestPowerup(game, tank);
  if (pu) {
    const a = rel(tank, pu.powerup.x, pu.powerup.y);
    f.push(1, Math.sin(a), Math.cos(a), Math.min(pu.dist / 1000, 2));
  } else {
    f.push(0, 0, 0, 2);
  }

  if (enemy) {
    const e = enemy.tank;
    const toMe = Math.atan2(tank.y - e.y, tank.x - e.x);
    f.push(Math.cos(P.normalizeAngle(toMe - e.angle)));
  } else {
    f.push(0);
  }

  return { features: f, ctx: { enemy, los, wp, danger, pu, canFire: fire } };
}

module.exports = { observe, createMemory, nextWaypoint, FEATURE_NAMES, RAY_ANGLES, RAY_MAX };
