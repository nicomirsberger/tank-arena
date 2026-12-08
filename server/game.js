/**
 * Autoritative Spielsimulation.
 * Läuft mit 60 Ticks/s, sendet jeden 2. Tick (30/s) einen kompakten Zustand.
 *
 * Zustandsnachricht 's' (kompakt, um Bandbreite zu sparen):
 *   st: Serverzeit in ms seit Spielstart
 *   tl: verbleibende Zeit in s (nur bei Zeitlimit, sonst null)
 *   p:  [id, x, y, winkel, flags, respawnIn, schildRest, schnellfeuerRest, tempoRest]
 *       flags: 1 = lebt, 2 = Spawnschutz, 4 = bewegt sich
 *   b:  [id, x, y, farbIndex]
 *   u:  [id, x, y, typIndex]      (Power-ups)
 *   ev: Ereignisse seit dem letzten Senden (Schuss, Abprall, Abschuss, ...)
 */
const C = require('./constants');
const { generateMap } = require('./map');

const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Kreis-Rechteck-Überlappung */
function circleRect(x, y, r, w) {
  const cx = clamp(x, w.x, w.x + w.w);
  const cy = clamp(y, w.y, w.y + w.h);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy < r * r;
}

class Game {
  /**
   * @param {object} opts
   * @param {{id,name,colorIndex,team}[]} opts.players
   * @param {{mode,winType,kills,minutes}} opts.settings
   * @param {(msg:object, isState?:boolean)=>void} opts.broadcast
   * @param {(result:object)=>void} opts.onEnd
   * @param {Function} [opts.rng]
   * @param {Map<number,{decide:Function}>} [opts.controllers] Bots: Spieler-ID -> Steuerung (siehe server/bots)
   * @param {Function} [opts.onTick] Wird nach den Bot-Entscheidungen jedes Ticks aufgerufen (Datenaufzeichnung)
   */
  constructor({ players, settings, broadcast, onEnd, rng = Math.random, controllers = new Map(), onTick = null }) {
    this.settings = settings;
    this.controllers = controllers;
    this.onTick = onTick;
    this.broadcast = broadcast;
    this.onEnd = onEnd;
    this.rng = rng;
    this.map = generateMap(rng);
    this.walls = this.map.walls;
    this.time = 0;
    this.tickCount = 0;
    this.tanks = new Map();
    this.bullets = [];
    this.nextBulletId = 1;
    this.powerups = [];
    this.nextPowerupId = 1;
    this.nextPowerupAt = C.POWERUP_FIRST;
    this.events = [];
    this.scoresDirty = true;
    this.ended = false;
    this.timer = null;
    this.timeLimit = settings.winType === 'time' ? settings.minutes * 60 : null;

    for (const p of players) {
      this.tanks.set(p.id, {
        id: p.id,
        name: p.name,
        colorIndex: p.colorIndex,
        team: p.team,
        x: 0,
        y: 0,
        angle: 0,
        alive: true,
        connected: true,
        moving: false,
        input: 0,
        lastShot: -10,
        respawnAt: 0,
        protectedUntil: 0,
        shieldUntil: 0,
        rapidUntil: 0,
        speedUntil: 0,
        kills: 0,
        deaths: 0,
      });
    }
    this.initialSpawn();
  }

  // ------------------------------------------------------------------ Ablauf

  start() {
    this.broadcast(this.startMessage());
    this.sendScores();
    let last = process.hrtime.bigint();
    let acc = 0;
    const dt = 1 / C.TICK_RATE;
    // Kurzes Intervall + Akkumulator => im Mittel exakt 60 Ticks/s
    this.timer = setInterval(() => {
      const now = process.hrtime.bigint();
      acc += Number(now - last) / 1e9;
      last = now;
      if (acc > 0.25) acc = 0.25; // nach Hängern nicht ewig aufholen
      while (acc >= dt && !this.ended) {
        acc -= dt;
        this.step(dt);
      }
    }, 5);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ended = true;
  }

  startMessage() {
    return {
      t: 'start',
      arena: { w: C.ARENA_W, h: C.ARENA_H, cell: C.CELL },
      grid: this.map.grid.map((row) => row.join('')),
      spawns: this.map.spawns,
      mode: this.settings.mode,
      winType: this.settings.winType,
      target: this.settings.winType === 'kills' ? this.settings.kills : this.settings.minutes,
      players: [...this.tanks.values()].map((t) => ({ id: t.id, name: t.name, colorIndex: t.colorIndex, team: t.team })),
      colors: C.COLORS,
      teams: C.TEAMS,
      powerupTypes: C.POWERUP_TYPES,
      consts: {
        tankRadius: C.TANK_RADIUS,
        bulletRadius: C.BULLET_RADIUS,
        powerupDuration: C.POWERUP_DURATION,
        respawnTime: C.RESPAWN_TIME,
        tickRate: C.TICK_RATE,
      },
    };
  }

  /** Ein Simulationsschritt. */
  step(dt) {
    this.time += dt;
    const t = this.time;

    // Bots entscheiden wie ein Spieler: sie setzen nur Tasten-Bits
    for (const [id, ctrl] of this.controllers) {
      const tank = this.tanks.get(id);
      if (tank && tank.connected && tank.alive) tank.input = ctrl.decide(this, tank) & 31;
    }
    if (this.onTick) this.onTick(this);

    for (const tank of this.tanks.values()) {
      if (!tank.connected) continue;
      if (!tank.alive) {
        if (t >= tank.respawnAt) this.respawn(tank);
        continue;
      }
      this.updateTank(tank, dt);
    }
    this.separateTanks();
    this.updateBullets(dt);
    if (this.ended) return;
    this.updatePowerups();

    if (this.timeLimit !== null && t >= this.timeLimit) {
      this.finish('time');
      return;
    }

    this.tickCount++;
    if (this.tickCount % C.SEND_EVERY === 0) this.sendState();
  }

  // ------------------------------------------------------------------ Eingaben

  setInput(id, bits) {
    const tank = this.tanks.get(id);
    if (tank) tank.input = bits & 31;
  }

  removePlayer(id) {
    const tank = this.tanks.get(id);
    if (!tank || !tank.connected) return;
    tank.connected = false;
    tank.alive = false;
    tank.input = 0;
    this.bullets = this.bullets.filter((b) => b.owner !== id);
    this.events.push(['leave', id, r1(tank.x), r1(tank.y)]);
    this.scoresDirty = true;
    if (this.ended) return;

    const active = [...this.tanks.values()].filter((x) => x.connected);
    if (this.settings.mode === 'teams') {
      const t0 = active.filter((x) => x.team === 0).length;
      const t1 = active.filter((x) => x.team === 1).length;
      if (t0 === 0 || t1 === 0) this.finish('players');
    } else if (active.length < 2) {
      this.finish('players');
    }
  }

  // ------------------------------------------------------------------ Panzer

  /** Startpositionen: FFA weit verteilt, Teams auf gegenüberliegenden Seiten. */
  initialSpawn() {
    const spawns = this.map.spawns;
    const tanks = [...this.tanks.values()];
    const place = (tank, s) => {
      tank.x = s.x;
      tank.y = s.y;
      tank.angle = Math.atan2(C.ARENA_H / 2 - s.y, C.ARENA_W / 2 - s.x);
      tank.protectedUntil = C.SPAWN_PROTECTION;
    };
    if (this.settings.mode === 'teams') {
      const left = spawns.filter((s) => s.x < C.ARENA_W / 2);
      const right = spawns.filter((s) => s.x >= C.ARENA_W / 2);
      const sides = this.rng() < 0.5 ? [left, right] : [right, left];
      for (const team of [0, 1]) {
        const free = this.shuffled(sides[team]);
        tanks.filter((tk) => tk.team === team).forEach((tk, i) => place(tk, free[i % free.length]));
      }
    } else {
      // Greedy: jeder nächste Startpunkt maximiert den Abstand zu den bereits gewählten
      const remaining = this.shuffled(spawns);
      const chosen = [remaining.shift()];
      while (remaining.length) {
        let best = 0;
        let bestDist = -1;
        remaining.forEach((s, i) => {
          const d = Math.min(...chosen.map((c) => Math.hypot(c.x - s.x, c.y - s.y)));
          if (d > bestDist) { bestDist = d; best = i; }
        });
        chosen.push(remaining.splice(best, 1)[0]);
      }
      this.shuffled(tanks).forEach((tk, i) => place(tk, chosen[i % chosen.length]));
    }
  }

  shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Respawn am Startpunkt mit dem größten Abstand zu allen lebenden Panzern. */
  respawn(tank) {
    const others = [...this.tanks.values()].filter((o) => o !== tank && o.connected && o.alive);
    let best = this.map.spawns[0];
    let bestScore = -Infinity;
    for (const s of this.map.spawns) {
      let d = others.length ? Math.min(...others.map((o) => Math.hypot(o.x - s.x, o.y - s.y))) : 1e6;
      // Gegnerische Kugeln in der Nähe meiden
      for (const b of this.bullets) if (Math.hypot(b.x - s.x, b.y - s.y) < 120) d -= 200;
      d += this.rng() * 30; // etwas Zufall bei Gleichstand
      if (d > bestScore) { bestScore = d; best = s; }
    }
    tank.x = best.x;
    tank.y = best.y;
    tank.angle = Math.atan2(C.ARENA_H / 2 - best.y, C.ARENA_W / 2 - best.x);
    tank.alive = true;
    tank.protectedUntil = this.time + C.SPAWN_PROTECTION;
    tank.shieldUntil = 0;
    tank.rapidUntil = 0;
    tank.speedUntil = 0;
    tank.lastShot = this.time - 10;
    this.events.push(['spawn', tank.id, r1(tank.x), r1(tank.y)]);
  }

  updateTank(tank, dt) {
    const k = tank.input;
    const t = this.time;
    const fast = t < tank.speedUntil;
    const mult = fast ? C.SPEED_FACTOR : 1;

    const turn = ((k & C.KEY_RIGHT) ? 1 : 0) - ((k & C.KEY_LEFT) ? 1 : 0);
    const move = ((k & C.KEY_UP) ? 1 : 0) - ((k & C.KEY_DOWN) ? 1 : 0);
    if (turn) tank.angle = normalizeAngle(tank.angle + turn * C.TANK_TURN_SPEED * (fast ? 1.2 : 1) * dt);
    if (move) {
      const speed = (move > 0 ? C.TANK_SPEED : C.TANK_SPEED * C.TANK_REVERSE_FACTOR) * mult * move;
      tank.x += Math.cos(tank.angle) * speed * dt;
      tank.y += Math.sin(tank.angle) * speed * dt;
      this.collideWalls(tank);
    }
    tank.moving = move !== 0 || turn !== 0;
    if (k & C.KEY_FIRE) this.tryFire(tank);
  }

  /** Schiebt einen Panzer aus Wänden und Arenarand heraus. */
  collideWalls(tank) {
    const R = C.TANK_RADIUS;
    for (let iter = 0; iter < 3; iter++) {
      let hit = false;
      for (const w of this.walls) {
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
  separateTanks() {
    const list = [...this.tanks.values()].filter((t) => t.connected && t.alive);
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
        this.collideWalls(a);
        this.collideWalls(b);
      }
    }
  }

  // ------------------------------------------------------------------ Schüsse

  tryFire(tank) {
    const t = this.time;
    const rapid = t < tank.rapidUntil;
    const cooldown = rapid ? C.RAPID_COOLDOWN : C.FIRE_COOLDOWN;
    const max = rapid ? C.RAPID_MAX_BULLETS : C.MAX_BULLETS;
    if (t - tank.lastShot < cooldown) return;
    let own = 0;
    for (const b of this.bullets) if (b.owner === tank.id) own++;
    if (own >= max) return;
    tank.lastShot = t;

    const cos = Math.cos(tank.angle);
    const sin = Math.sin(tank.angle);
    const bx = tank.x + cos * (C.BARREL_LENGTH - 2);
    const by = tank.y + sin * (C.BARREL_LENGTH - 2);
    // Rohr steckt in der Wand: Schuss verpufft
    const midX = tank.x + cos * C.TANK_RADIUS;
    const midY = tank.y + sin * C.TANK_RADIUS;
    if (this.bulletBlocked(bx, by) || this.bulletBlocked(midX, midY)) {
      this.events.push(['fizzle', r1(bx), r1(by)]);
      return;
    }
    const bullet = {
      id: this.nextBulletId++,
      owner: tank.id,
      team: tank.team,
      colorIndex: tank.colorIndex,
      x: bx,
      y: by,
      vx: cos * C.BULLET_SPEED,
      vy: sin * C.BULLET_SPEED,
      born: t,
      bounces: 0,
    };
    this.bullets.push(bullet);
    this.events.push(['shot', tank.id, r1(bx), r1(by), r3(tank.angle)]);
  }

  bulletBlocked(x, y) {
    const r = C.BULLET_RADIUS;
    if (x < r || y < r || x > C.ARENA_W - r || y > C.ARENA_H - r) return true;
    for (const w of this.walls) if (circleRect(x, y, r, w)) return true;
    return false;
  }

  updateBullets(dt) {
    const t = this.time;
    const SUB = 2; // Teilschritte gegen "Durchtunneln"
    const sdt = dt / SUB;
    const keep = [];
    const isTeams = this.settings.mode === 'teams';
    const hitDist = C.TANK_RADIUS + C.BULLET_RADIUS;

    for (const b of this.bullets) {
      if (t - b.born > C.BULLET_LIFETIME) {
        this.events.push(['fizzle', r1(b.x), r1(b.y)]);
        continue;
      }
      let dead = false;
      for (let s = 0; s < SUB && !dead; s++) {
        let bounced = false;
        b.x += b.vx * sdt;
        if (this.bulletBlocked(b.x, b.y)) { b.x -= b.vx * sdt; b.vx = -b.vx; bounced = true; }
        b.y += b.vy * sdt;
        if (this.bulletBlocked(b.x, b.y)) { b.y -= b.vy * sdt; b.vy = -b.vy; bounced = true; }
        if (bounced) {
          b.bounces++;
          if (b.bounces > C.BULLET_MAX_BOUNCES) {
            this.events.push(['fizzle', r1(b.x), r1(b.y)]);
            dead = true;
            break;
          }
          this.events.push(['bounce', r1(b.x), r1(b.y), b.colorIndex]);
        }
        // Treffer prüfen
        for (const tank of this.tanks.values()) {
          if (!tank.connected || !tank.alive) continue;
          if (tank.id === b.owner && b.bounces === 0) continue; // eigene Kugel erst nach Abprall gefährlich
          if (isTeams && tank.id !== b.owner && tank.team === b.team) continue; // kein Friendly Fire
          const dx = tank.x - b.x;
          const dy = tank.y - b.y;
          if (dx * dx + dy * dy < hitDist * hitDist) {
            this.hitTank(tank, b);
            dead = true;
            break;
          }
        }
        if (this.ended) return;
      }
      if (!dead) keep.push(b);
    }
    this.bullets = keep;
  }

  hitTank(tank, bullet) {
    const t = this.time;
    if (t < tank.protectedUntil) {
      this.events.push(['deflect', tank.id, r1(bullet.x), r1(bullet.y)]);
      return;
    }
    if (t < tank.shieldUntil) {
      tank.shieldUntil = 0;
      this.events.push(['shield', tank.id, r1(tank.x), r1(tank.y)]);
      return;
    }
    this.kill(tank, this.tanks.get(bullet.owner));
  }

  kill(victim, killer) {
    victim.alive = false;
    victim.deaths++;
    victim.respawnAt = this.time + C.RESPAWN_TIME;
    victim.shieldUntil = victim.rapidUntil = victim.speedUntil = 0;
    victim.input &= ~C.KEY_FIRE;
    const scored = killer && killer !== victim &&
      (this.settings.mode !== 'teams' || killer.team !== victim.team);
    if (scored) killer.kills++;
    this.events.push(['kill', killer ? killer.id : 0, victim.id, r1(victim.x), r1(victim.y)]);
    this.scoresDirty = true;
    this.checkKillWin();
  }

  // ------------------------------------------------------------------ Power-ups

  updatePowerups() {
    const t = this.time;
    if (t >= this.nextPowerupAt) {
      this.nextPowerupAt = t + C.POWERUP_INTERVAL;
      if (this.powerups.length < C.POWERUP_MAX) this.spawnPowerup();
    }
    const pickDist = C.TANK_RADIUS + C.POWERUP_RADIUS;
    for (const tank of this.tanks.values()) {
      if (!tank.connected || !tank.alive) continue;
      for (let i = this.powerups.length - 1; i >= 0; i--) {
        const pu = this.powerups[i];
        if (Math.hypot(pu.x - tank.x, pu.y - tank.y) >= pickDist) continue;
        const until = t + C.POWERUP_DURATION;
        if (pu.type === 'shield') tank.shieldUntil = until;
        else if (pu.type === 'rapid') tank.rapidUntil = until;
        else tank.speedUntil = until;
        this.powerups.splice(i, 1);
        this.events.push(['pick', tank.id, C.POWERUP_TYPES.indexOf(pu.type), r1(pu.x), r1(pu.y)]);
      }
    }
  }

  spawnPowerup() {
    const tanks = [...this.tanks.values()].filter((tk) => tk.connected && tk.alive);
    const candidates = this.map.freeCells.filter((c) =>
      tanks.every((tk) => Math.hypot(tk.x - c.x, tk.y - c.y) > 150) &&
      this.powerups.every((p) => Math.hypot(p.x - c.x, p.y - c.y) > 200));
    const pool = candidates.length ? candidates : this.map.freeCells;
    const spot = pool[Math.floor(this.rng() * pool.length)];
    const type = C.POWERUP_TYPES[Math.floor(this.rng() * C.POWERUP_TYPES.length)];
    this.powerups.push({ id: this.nextPowerupId++, x: spot.x, y: spot.y, type });
  }

  // ------------------------------------------------------------------ Wertung

  teamScores() {
    const s = [0, 0];
    for (const tk of this.tanks.values()) if (tk.team === 0 || tk.team === 1) s[tk.team] += tk.kills;
    return s;
  }

  checkKillWin() {
    if (this.settings.winType !== 'kills') return;
    const target = this.settings.kills;
    if (this.settings.mode === 'teams') {
      if (this.teamScores().some((s) => s >= target)) this.finish('kills');
    } else if ([...this.tanks.values()].some((tk) => tk.kills >= target)) {
      this.finish('kills');
    }
  }

  ranking() {
    return [...this.tanks.values()]
      .map((tk) => ({
        id: tk.id, name: tk.name, colorIndex: tk.colorIndex, team: tk.team,
        kills: tk.kills, deaths: tk.deaths, connected: tk.connected,
      }))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
  }

  finish(reason) {
    if (this.ended) return;
    this.ended = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // Letzten Zustand (inkl. Abschuss-Ereignis) noch senden
    this.sendState();

    const ranking = this.ranking();
    const teamScores = this.teamScores();
    let winner;
    if (this.settings.mode === 'teams') {
      if (teamScores[0] > teamScores[1]) winner = { type: 'team', team: 0 };
      else if (teamScores[1] > teamScores[0]) winner = { type: 'team', team: 1 };
      else winner = { type: 'draw' };
    } else {
      const top = ranking[0];
      const tied = ranking.filter((r) => r.kills === top.kills);
      winner = tied.length > 1 ? { type: 'draw', ids: tied.map((r) => r.id) } : { type: 'player', id: top.id };
    }
    this.onEnd({
      t: 'end',
      reason,
      mode: this.settings.mode,
      winType: this.settings.winType,
      winner,
      ranking,
      teamScores,
      duration: Math.round(this.time),
    });
  }

  // ------------------------------------------------------------------ Netzwerk

  sendScores() {
    this.scoresDirty = false;
    this.broadcast({
      t: 'sc',
      p: [...this.tanks.values()].map((tk) => [tk.id, tk.kills, tk.deaths, tk.connected ? 1 : 0]),
      ts: this.teamScores(),
    });
  }

  sendState() {
    if (this.scoresDirty) this.sendScores();
    const t = this.time;
    const p = [];
    for (const tk of this.tanks.values()) {
      if (!tk.connected) continue;
      const flags = (tk.alive ? 1 : 0) | (t < tk.protectedUntil ? 2 : 0) | (tk.moving && tk.alive ? 4 : 0);
      p.push([
        tk.id, r1(tk.x), r1(tk.y), r3(tk.angle), flags,
        tk.alive ? 0 : r1(Math.max(0, tk.respawnAt - t)),
        r1(Math.max(0, tk.shieldUntil - t)),
        r1(Math.max(0, tk.rapidUntil - t)),
        r1(Math.max(0, tk.speedUntil - t)),
      ]);
    }
    const msg = {
      t: 's',
      st: Math.round(t * 1000),
      tl: this.timeLimit !== null ? r1(Math.max(0, this.timeLimit - t)) : null,
      p,
      b: this.bullets.map((b) => [b.id, r1(b.x), r1(b.y), b.colorIndex]),
      u: this.powerups.map((u) => [u.id, u.x, u.y, C.POWERUP_TYPES.indexOf(u.type)]),
      ev: this.events,
    };
    this.events = [];
    this.broadcast(msg, true);
  }
}

module.exports = { Game };
