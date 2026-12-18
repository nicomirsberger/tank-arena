/**
 * Merkmalsvektor aus der fairen Sicht. VERTRAG MIT PYTHON: Reihenfolge von FEATURE_NAMES
 * und FEATURES_VERSION nicht ändern, ohne Modelle neu zu trainieren.
 * Alle Winkel sind relativ zur Blickrichtung des eigenen Panzers (x = vorwärts, y = links/rechts).
 * Kugelgeschwindigkeit: absolute Geschwindigkeit der Kugel, in das Koordinatensystem der eigenen Blickrichtung gedreht.
 * prev_*: die Tasten der vorherigen Entscheidung bzw. Abtastung (ca. 0,1 s vorher), normalisiert wie eine Aktion.
 * Version 2: prev_* angehängt (Menschen halten Tasten gedrückt – das ist der stärkste Hinweis auf die nächste Aktion).
 */
const C = require('../constants');
const { clamp, normalizeAngle } = require('../game/util');
const { actionToBits, bitsToAction } = require('./actions');

const FEATURES_VERSION = 2;
const MAX_DIST = 1835;       // Arena-Diagonale (ca.)
const RAY_RANGE = 400;
const RAY_COUNT = 8;
const TIMER_SCALE = 8;
const NEAR_ENEMIES = 2;
const NEAR_BULLETS = 3;
const POWERUP_TYPES = C.POWERUP_TYPES;
const MINES_SCALE = 3;

const FEATURE_NAMES = [
  'self_x', 'self_y', 'self_cos', 'self_sin',
  'self_protected', 'self_shield', 'self_rapid', 'self_speed', 'self_ricochet', 'self_cloak', 'self_mines',
  'self_cooldown_ready', 'self_bullets_ratio',
];
for (let i = 0; i < NEAR_ENEMIES; i++) {
  FEATURE_NAMES.push(`enemy${i}_cos`, `enemy${i}_sin`, `enemy${i}_dist`, `enemy${i}_los`,
    `enemy${i}_aiming`, `enemy${i}_shield`, `enemy${i}_present`);
}
for (let i = 0; i < RAY_COUNT; i++) FEATURE_NAMES.push(`ray${i}_dist`);
for (let i = 0; i < NEAR_BULLETS; i++) {
  FEATURE_NAMES.push(`bullet${i}_rx`, `bullet${i}_ry`, `bullet${i}_vx`, `bullet${i}_vy`,
    `bullet${i}_dangerous`, `bullet${i}_present`);
}
FEATURE_NAMES.push('powerup_cos', 'powerup_sin', 'powerup_dist');
for (const type of POWERUP_TYPES) FEATURE_NAMES.push(`powerup_is_${type}`);
FEATURE_NAMES.push('powerup_present');
const PREV_KEYS = [['prev_left', C.KEY_LEFT], ['prev_right', C.KEY_RIGHT], ['prev_forward', C.KEY_UP],
  ['prev_back', C.KEY_DOWN], ['prev_fire', C.KEY_FIRE]];
for (const [name] of PREV_KEYS) FEATURE_NAMES.push(name);

/** Strahl gegen Rechteck (Slab-Methode): Eintrittsabstand t oder Infinity. */
function rayRect(ox, oy, dx, dy, w) {
  let tmin = -Infinity;
  let tmax = Infinity;
  for (const [o, d, lo, hi] of [[ox, dx, w.x, w.x + w.w], [oy, dy, w.y, w.y + w.h]]) {
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return Infinity;
    } else {
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return Infinity;
    }
  }
  if (tmax < 0) return Infinity;
  return Math.max(tmin, 0);
}

/** Abstand vom Punkt entlang (dx,dy) bis zur nächsten Wand oder Arenagrenze. */
function rayDistance(walls, ox, oy, dx, dy) {
  let best = Infinity;
  if (dx > 1e-12) best = Math.min(best, (C.ARENA_W - ox) / dx);
  else if (dx < -1e-12) best = Math.min(best, -ox / dx);
  if (dy > 1e-12) best = Math.min(best, (C.ARENA_H - oy) / dy);
  else if (dy < -1e-12) best = Math.min(best, -oy / dy);
  for (const w of walls) best = Math.min(best, rayRect(ox, oy, dx, dy, w));
  return Math.max(best, 0);
}

/** Freie Sichtlinie zwischen zwei Punkten (Strecke gegen Wand-Rechtecke und Arenagrenze). */
function hasLineOfSight(walls, x1, y1, x2, y2) {
  if (x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0 || x1 > C.ARENA_W || x2 > C.ARENA_W
    || y1 > C.ARENA_H || y2 > C.ARENA_H) return false;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return true;
  const ux = dx / len;
  const uy = dy / len;
  for (const w of walls) if (rayRect(x1, y1, ux, uy, w) < len) return false;
  return true;
}

const byDist = (self) => (a, b) => Math.hypot(a.x - self.x, a.y - self.y) - Math.hypot(b.x - self.x, b.y - self.y);

/** @param {number} [prevBits] Eingabe-Bits der vorherigen Entscheidung/Abtastung (0 = keine) */
function extractFeatures(view, prevBits = 0) {
  const s = view.self;
  const f = [];
  const cosA = Math.cos(s.angle);
  const sinA = Math.sin(s.angle);
  const bearing = (x, y) => normalizeAngle(Math.atan2(y - s.y, x - s.x) - s.angle);
  const timer = (v) => clamp(v / TIMER_SCALE, 0, 1);

  f.push(s.x / (C.ARENA_W / 2) - 1, s.y / (C.ARENA_H / 2) - 1, cosA, sinA,
    s.protected > 0 ? 1 : 0, timer(s.shield), timer(s.rapid), timer(s.speed), timer(s.ricochet), timer(s.cloak),
    clamp((s.mines || 0) / MINES_SCALE, 0, 1),
    s.cooldownReady ? 1 : 0, s.maxBullets ? s.ownBullets / s.maxBullets : 0);

  const enemies = [...view.enemies].sort(byDist(s));
  for (let i = 0; i < NEAR_ENEMIES; i++) {
    const e = enemies[i];
    if (!e) { f.push(0, 0, 1, 0, 0, 0, 0); continue; }
    const b = bearing(e.x, e.y);
    f.push(Math.cos(b), Math.sin(b), clamp(Math.hypot(e.x - s.x, e.y - s.y) / MAX_DIST, 0, 1),
      hasLineOfSight(view.walls, s.x, s.y, e.x, e.y) ? 1 : 0,
      Math.cos(e.angle - Math.atan2(s.y - e.y, s.x - e.x)), e.shield > 0 ? 1 : 0, 1);
  }

  for (let i = 0; i < RAY_COUNT; i++) {
    const a = s.angle + (i * 2 * Math.PI) / RAY_COUNT;
    f.push(clamp(rayDistance(view.walls, s.x, s.y, Math.cos(a), Math.sin(a)) / RAY_RANGE, 0, 1));
  }

  const bullets = [...view.bullets].sort(byDist(s));
  for (let i = 0; i < NEAR_BULLETS; i++) {
    const b = bullets[i];
    if (!b) { f.push(0, 0, 0, 0, 0, 0); continue; }
    const rx = b.x - s.x;
    const ry = b.y - s.y;
    f.push(
      clamp((rx * cosA + ry * sinA) / RAY_RANGE, -1, 1), clamp((-rx * sinA + ry * cosA) / RAY_RANGE, -1, 1),
      clamp((b.vx * cosA + b.vy * sinA) / C.BULLET_SPEED, -1, 1),
      clamp((-b.vx * sinA + b.vy * cosA) / C.BULLET_SPEED, -1, 1),
      b.dangerous ? 1 : 0, 1);
  }

  const pu = [...view.powerups].sort(byDist(s))[0];
  if (pu) {
    const b = bearing(pu.x, pu.y);
    f.push(Math.cos(b), Math.sin(b), clamp(Math.hypot(pu.x - s.x, pu.y - s.y) / MAX_DIST, 0, 1));
    for (const type of POWERUP_TYPES) f.push(pu.type === type ? 1 : 0);
    f.push(1);
  } else {
    f.push(0, 0, 1);
    for (let i = 0; i < POWERUP_TYPES.length; i++) f.push(0);
    f.push(0);
  }

  const prev = actionToBits(bitsToAction(prevBits || 0));
  for (const [, mask] of PREV_KEYS) f.push(prev & mask ? 1 : 0);

  return Float32Array.from(f);
}

module.exports = { FEATURES_VERSION, FEATURE_NAMES, extractFeatures, hasLineOfSight, rayDistance };
