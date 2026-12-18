/**
 * Regelbasierte Bot-Policy (Rookie / Soldat). Reagiert verzögert auf einen Puffer älterer Sichten,
 * zielt mit Vorhalt und Rauschen, sucht ohne Sichtlinie per A* und weicht (optional) Schüssen aus.
 */
const C = require('../../constants');
const { normalizeAngle } = require('../../game/util');
const { hasLineOfSight } = require('../features');
const { findPath } = require('../pathfinding');

const TURN_DEADZONE = 0.155;    // rad: halbe Drehung pro Entscheidung (6 Ticks x 3,1 rad/s / 60 = 0,31 rad)
const MOVE_ANGLE = 0.9;         // rad: nur vorwärts fahren, wenn ungefähr ausgerichtet
const DODGE_WINDOW = 0.6;       // s
const DODGE_DIST = 30;          // px
const BOUNCE_MAX_PATH = 1300;   // px, Reichweite einer abgeprallten Kugel
const BUFFER_SIZE = 16;
const BOUNCE_TRIES = 5;         // Entscheidungen am Stück, die ein Abprallschuss anvisiert wird
const BOUNCE_PAUSE = 15;        // danach so viele Entscheidungen lang wieder verfolgen

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const action = (turn, move, fire) => turn * 6 + move * 2 + (fire ? 1 : 0);

function createRulesPolicy({ reactionMs, aimNoise, fireMaxError, bounceShots, dodge, powerupChance }) {
  // Eine Drehung dauert 6 Ticks (~0,31 rad): nur drehen, wenn es den Fehler verkleinert
  const turnOf = (err) => (Math.abs(err) < TURN_DEADZONE ? 0 : err > 0 ? 2 : 1);
  const buffer = [];
  const lastSeen = new Map();   // Gegner-ID -> letzte verarbeitete Position (für Geschwindigkeitsschätzung)
  let bounceTries = 0;
  let bouncePause = 0;
  const wanted = new Map();     // Power-up-Position -> ob dieser Bot es holen will

  function delayedView(latest) {
    buffer.push(latest);
    if (buffer.length > BUFFER_SIZE) buffer.shift();
    // Sicht, deren Alter der Reaktionszeit am nächsten kommt
    const want = reactionMs / 1000;
    let best = buffer[buffer.length - 1];
    for (const v of buffer) if (Math.abs(latest.t - v.t - want) < Math.abs(latest.t - best.t - want) - 1e-9) best = v;
    return best;
  }

  function enemyVelocity(e, t) {
    const prev = lastSeen.get(e.id);
    lastSeen.set(e.id, { x: e.x, y: e.y, t });
    if (!prev || t - prev.t < 0.05 || t - prev.t > 1) return { x: 0, y: 0 };
    const vx = (e.x - prev.x) / (t - prev.t);
    const vy = (e.y - prev.y) / (t - prev.t);
    const s = Math.hypot(vx, vy);
    return s > C.TANK_SPEED ? { x: (vx / s) * C.TANK_SPEED, y: (vy / s) * C.TANK_SPEED } : { x: vx, y: vy };
  }

  /** Abprallschuss über die vier Arenakanten: Zielwinkel oder null. */
  function bounceAim(me, e, walls) {
    let best = null;
    const mirrors = [
      { img: { x: -e.x, y: e.y }, hit: (k) => ({ x: 0, y: me.y + (e.y - me.y) * k }) },
      { img: { x: 2 * C.ARENA_W - e.x, y: e.y }, hit: (k) => ({ x: C.ARENA_W, y: me.y + (e.y - me.y) * k }) },
      { img: { x: e.x, y: -e.y }, hit: (k) => ({ x: me.x + (e.x - me.x) * k, y: 0 }) },
      { img: { x: e.x, y: 2 * C.ARENA_H - e.y }, hit: (k) => ({ x: me.x + (e.x - me.x) * k, y: C.ARENA_H }) },
    ];
    for (const m of mirrors) {
      const total = dist(me, m.img);
      if (total > BOUNCE_MAX_PATH || total < 1) continue;
      // Auftreffpunkt: Schnitt der Strecke Ich->Spiegelbild mit der Kante
      let p;
      if (m.img.x < 0) p = { x: 0, y: me.y + (m.img.y - me.y) * (me.x / (me.x - m.img.x)) };
      else if (m.img.x > C.ARENA_W) p = { x: C.ARENA_W, y: me.y + (m.img.y - me.y) * ((C.ARENA_W - me.x) / (m.img.x - me.x)) };
      else if (m.img.y < 0) p = { x: me.x + (m.img.x - me.x) * (me.y / (me.y - m.img.y)), y: 0 };
      else p = { x: me.x + (m.img.x - me.x) * ((C.ARENA_H - me.y) / (m.img.y - me.y)), y: C.ARENA_H };
      if (hasLineOfSight(walls, me.x, me.y, p.x, p.y) && hasLineOfSight(walls, p.x, p.y, e.x, e.y)
        && (!best || total < best.total)) {
        best = { total, angle: Math.atan2(m.img.y - me.y, m.img.x - me.x) };
      }
    }
    return best;
  }

  function dodgeHeading(me, bullets) {
    for (const b of bullets) {
      if (!b.dangerous) continue;
      const sp2 = b.vx * b.vx + b.vy * b.vy;
      if (sp2 < 1) continue;
      const rx = me.x - b.x;
      const ry = me.y - b.y;
      const tca = (rx * b.vx + ry * b.vy) / sp2;
      if (tca < 0 || tca > DODGE_WINDOW) continue;
      const cx = b.x + b.vx * tca - me.x;
      const cy = b.y + b.vy * tca - me.y;
      if (Math.hypot(cx, cy) > DODGE_DIST) continue;
      const base = Math.atan2(b.vy, b.vx);
      const a1 = base + Math.PI / 2;
      const a2 = base - Math.PI / 2;
      return Math.abs(normalizeAngle(a1 - me.angle)) <= Math.abs(normalizeAngle(a2 - me.angle)) ? a1 : a2;
    }
    return null;
  }

  return {
    name: 'rules',
    label: 'Regeln',
    decide(latest, _features, rng = Math.random) {
      const view = delayedView(latest);
      const me = latest.self;       // eigene Geometrie immer frisch, sonst schwingt das Lenken
      const walls = view.walls;
      const noise = () => (rng() * 2 - 1) * aimNoise;

      // Power-up-Wunsch pro Position einmalig würfeln
      for (const p of view.powerups) {
        const k = `${p.x},${p.y}`;
        if (!wanted.has(k)) wanted.set(k, rng() < powerupChance);
      }

      // Ziel: nächster sichtbarer Gegner mit Sichtlinie
      let target = null;
      let nearest = null;
      for (const e of view.enemies) {
        const d = dist(me, e);
        if (!nearest || d < nearest.d) nearest = { e, d };
        if (hasLineOfSight(walls, me.x, me.y, e.x, e.y) && (!target || d < target.d)) target = { e, d };
      }
      const velocities = new Map();
      for (const e of view.enemies) velocities.set(e.id, enemyVelocity(e, view.t));

      if (target) bounceTries = 0;
      let turn = 0;
      let move = 0;
      let fire = false;

      if (target) {
        const e = target.e;
        const vel = velocities.get(e.id);
        const T = target.d / C.BULLET_SPEED + (latest.t - view.t); // Flugzeit + Alter der Sicht
        const px = e.x + vel.x * T;
        const py = e.y + vel.y * T;
        const err = normalizeAngle(Math.atan2(py - me.y, px - me.x) - me.angle + noise());
        turn = turnOf(err);
        if (Math.abs(err) < fireMaxError && !e.protected && me.cooldownReady) fire = true;
        if (Math.abs(err) < MOVE_ANGLE) {
          if (target.d > 320) move = 1;
          else if (target.d < 140) move = 2;
        }
      } else {
        let bounce = null;
        if (bouncePause > 0) bouncePause--;
        else if (bounceShots && nearest) bounce = bounceAim(me, nearest.e, walls);
        if (bounce && ++bounceTries > BOUNCE_TRIES) { bounce = null; bounceTries = 0; bouncePause = BOUNCE_PAUSE; }
        if (bounce) {
          const err = normalizeAngle(bounce.angle - me.angle + noise());
          turn = turnOf(err);
          const tol = Math.min(fireMaxError, Math.max(0.05, Math.atan(22 / bounce.total)));
          if (Math.abs(err) < tol && me.cooldownReady) fire = true;
        } else {
          // Weg zum Power-up (falls gewollt und näher) oder zum nächsten Gegner
          let goal = null;
          let goalD = Infinity;
          for (const p of view.powerups) {
            if (!wanted.get(`${p.x},${p.y}`)) continue;
            const d = dist(me, p);
            if (d < goalD) { goal = p; goalD = d; }
          }
          if (nearest && (!goal || nearest.d < goalD * 0.5)) goal = nearest.e;
          if (goal) {
            const path = findPath(view.grid, me, goal);
            const wp = path && path.length > 1 ? path[1] : goal;
            const err = normalizeAngle(Math.atan2(wp.y - me.y, wp.x - me.x) - me.angle);
            turn = turnOf(err);
            if (Math.abs(err) < 1.0) move = 1;
          }
        }
      }

      if (dodge) {
        const h = dodgeHeading(me, view.bullets);
        if (h !== null) {
          const err = normalizeAngle(h - me.angle);
          turn = turnOf(err);
          move = Math.abs(err) < 1.2 ? 1 : 0;
        }
      }
      // Rückwärts + Feuer legt bei Minenvorrat eine Mine (kein Schuss): dann lieber nicht feuern
      if (move === 2 && latest.self.mines > 0) fire = false;
      return { action: action(turn, move, fire), label: 'Regeln' };
    },
  };
}

module.exports = { createRulesPolicy };
