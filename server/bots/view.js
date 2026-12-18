/**
 * Faire Sicht eines Bots: nur, was ein Mensch auch sehen könnte
 * (keine Eingaben anderer Panzer, keine getarnten Gegner, fremde Minen nur als Flimmern).
 * Zeiten sind verbleibende Sekunden.
 */
const C = require('../constants');

const MINE_SHIMMER = 80;

const remaining = (until, t) => Math.max(0, (until || 0) - t);

function isCloaked(tank, t) {
  return t < (tank.cloakUntil || 0) && !(t < (tank.revealedUntil || 0));
}

function buildView(game, tankId) {
  const t = game.time;
  const me = game.tanks.get(tankId);
  const teamed = me.team !== null && me.team !== undefined;
  const rapid = t < me.rapidUntil;
  const cooldown = rapid ? C.RAPID_COOLDOWN : C.FIRE_COOLDOWN;
  const maxBullets = rapid ? C.RAPID_MAX_BULLETS : C.MAX_BULLETS;

  let ownBullets = 0;
  for (const b of game.bullets) if (b.owner === tankId) ownBullets++;

  const enemies = [];
  const allies = [];
  for (const o of game.tanks.values()) {
    if (o.id === tankId || !o.alive || o.connected === false) continue;
    const ally = teamed && o.team === me.team;
    if (!ally && isCloaked(o, t)) continue;
    const entry = {
      id: o.id, x: o.x, y: o.y, angle: o.angle, team: o.team ?? null,
      protected: t < o.protectedUntil, shield: remaining(o.shieldUntil, t),
    };
    (ally ? allies : enemies).push(entry);
  }

  const bullets = game.bullets.map((b) => {
    const own = b.owner === tankId;
    const friendly = teamed && !own && b.team === me.team;
    return {
      x: b.x, y: b.y, vx: b.vx, vy: b.vy, own,
      dangerous: !friendly && !(own && b.bounces === 0),
    };
  });

  const mines = [];
  for (const m of game.mines || []) {
    const own = m.owner === tankId;
    const friendly = own || (teamed && m.team === me.team);
    if (friendly || Math.hypot(m.x - me.x, m.y - me.y) <= MINE_SHIMMER) {
      mines.push({ x: m.x, y: m.y, own });
    }
  }

  return {
    t,
    self: {
      id: me.id, x: me.x, y: me.y, angle: me.angle, alive: me.alive, team: me.team ?? null,
      protected: remaining(me.protectedUntil, t),
      shield: remaining(me.shieldUntil, t),
      rapid: remaining(me.rapidUntil, t),
      speed: remaining(me.speedUntil, t),
      ricochet: remaining(me.ricochetUntil, t),
      cloak: remaining(me.cloakUntil, t),
      mines: me.mines || 0,
      cooldownReady: t - me.lastShot >= cooldown,
      ownBullets,
      maxBullets,
    },
    enemies,
    allies,
    bullets,
    powerups: game.powerups.map((p) => ({ x: p.x, y: p.y, type: p.type })),
    mines,
    grid: game.map.grid,
    walls: game.walls,
  };
}

module.exports = { buildView };
