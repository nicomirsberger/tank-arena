/**
 * Autoritative Spielsimulation.
 * Läuft mit 60 Ticks/s, sendet jeden 2. Tick (30/s) einen kompakten Zustand.
 * Die Logik liegt in Systemmodulen (tanks, bullets, powerups, scoring, net) und
 * Modus-Objekten (modes/); diese Klasse hält den Zustand und verdrahtet alles.
 *
 * Zustandsnachricht 's' (kompakt, um Bandbreite zu sparen):
 *   st: Serverzeit in ms seit Spielstart
 *   tl: verbleibende Zeit in s (nur bei Zeitlimit, sonst null)
 *   p:  [id, x, y, winkel, flags, respawnIn, schildRest, schnellfeuerRest, tempoRest,
 *        abprallRest, tarnRest, minen]
 *       flags: 1 = lebt, 2 = Spawnschutz, 4 = bewegt sich, 8 = getarnt
 *       (getarnte Gegner fehlen in der Nachricht; tarnRest/minen nur für Besitzer und Team)
 *   m:  [id, x, y, flags]         (Minen; flags: 1 = eigene/Team, 2 = Flimmern in der Nähe)
 *   b:  [id, x, y, farbIndex]
 *   u:  [id, x, y, typIndex]      (Power-ups)
 *   ev: Ereignisse seit dem letzten Senden (Schuss, Abprall, Abschuss, ...)
 */
const C = require('../constants');
const { generateMap } = require('../map');
const { r1 } = require('./util');
const { getMode } = require('./modes');
const { updateTank, separateTanks, respawn } = require('./tanks');
const { updateBullets } = require('./bullets');
const { updatePowerups } = require('./powerups');
const { updateMines } = require('./mines');
const { buildResult } = require('./scoring');
const { startMessage, scoresMessage, stateFor } = require('./net');
const { createBotController } = require('../bots/factory');
const { createPolicy } = require('../bots/levels');
const { mulberry32 } = require('../util/rng');

class Game {
  /**
   * @param {object} opts
   * @param {{id,name,colorIndex,team,kind?,level?}[]} opts.players
   * @param {{mode,winType,kills,minutes}} opts.settings
   * @param {(msg:object, isState?:boolean)=>void} opts.broadcast
   * @param {(result:object)=>void} opts.onEnd
   * @param {Function} [opts.rng]
   * @param {(buildFor:(viewerId:number|null)=>object)=>void} [opts.sendState]
   * @param {string} [opts.mapStyle] Kartenstil (standard|open|dense), nur für den Headless-Runner
   * @param {object} [opts.models] geladene Bot-Modelle (für Überlebensmodus-Wellen)
   * @param {(game:Game, tank:object)=>{tick:Function}} [opts.botFactory] erzeugt den Controller eines Wellen-Bots
   * @param {number[]} [opts.spectators] Ids der Zuschauer (Menschen ohne Panzer, halten die Partie am Leben)
   */
  constructor({ players, settings, broadcast, onEnd, rng = Math.random, sendState, models = {}, botFactory, mapStyle, spectators = [] }) {
    this.settings = settings;
    this.broadcast = broadcast;
    this.onEnd = onEnd;
    this.rng = rng;
    this.models = models;
    this.botFactory = botFactory || ((game, tank) => createBotController(game, tank, mulberry32(Math.floor(game.rng() * 2 ** 32))));
    this.sendStateFn = sendState || ((buildFor) => this.broadcast(buildFor(null), true));
    this.mode = getMode(settings.mode);
    this.map = generateMap(rng, mapStyle ? { style: mapStyle } : undefined);
    this.walls = this.map.walls;
    this.time = 0;
    this.tickCount = 0;
    this.tanks = new Map();
    this.bullets = [];
    this.nextBulletId = 1;
    this.powerups = [];
    this.nextPowerupId = 1;
    this.mines = [];
    this.nextMineId = 1;
    this.nextPowerupAt = C.POWERUP_FIRST;
    this.events = [];
    this.scoresDirty = true;
    this.ended = false;
    this.brainEnabled = false; // Bot-Gehirn: Zustände enthalten dann `br` (setzt Room)
    this.timer = null;
    this.timeLimit = settings.winType === 'time' ? settings.minutes * 60 : null;
    this.controllers = [];
    this.listeners = new Map();
    this.spectators = new Set(spectators);

    for (const p of players) this.addTank(p);
    this.mode.setup(this);
    this.mode.initialSpawn(this);
  }

  /** Legt einen Panzer an (Startspieler, Wellen-Bots im Überlebensmodus, Tests). Position setzt der Aufrufer. */
  addTank(p) {
    const tank = {
      id: p.id,
      name: p.name,
      colorIndex: p.colorIndex,
      team: p.team,
      kind: p.kind || 'human',
      level: p.level,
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
      ricochetUntil: 0,
      cloakUntil: 0,
      revealedUntil: 0,
      mines: 0,
      kills: 0,
      deaths: 0,
    };
    this.tanks.set(tank.id, tank);
    this.scoresDirty = true;
    return tank;
  }

  /** Entfernt einen Panzer samt Kugeln, Minen und Controller vollständig (Wellen-Bots). */
  deleteTank(id) {
    this.tanks.delete(id);
    this.bullets = this.bullets.filter((b) => b.owner !== id);
    this.mines = this.mines.filter((m) => m.owner !== id);
    this.controllers = this.controllers.filter((c) => c.tankId !== id);
    this.scoresDirty = true;
  }

  // ------------------------------------------------------------------ Ereignisse & Steuerung

  /** Registriert einen Listener für 'tick', 'kill', 'pick', 'shot', 'spawn', 'wave', 'end'. */
  on(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(fn);
  }

  emit(name, ...args) {
    const list = this.listeners.get(name);
    if (list) for (const fn of list) fn(...args);
  }

  /** Controller (z. B. Bots): c.tick(game) läuft zu Beginn jedes Schritts. */
  addController(c) {
    this.controllers.push(c);
  }

  /**
   * Führt einen Controller aus. Ein Fehler (z. B. in einer Policy) darf die Partie nie beenden:
   * Beim ersten Fehler gibt es eine Warnung und der Bot spielt als Soldat weiter; klappt auch das nicht,
   * steht er still (Eingabe 0).
   */
  tickController(c) {
    try {
      c.tick(this);
      return;
    } catch (err) {
      if (!c.crashed) {
        c.crashed = true;
        let fallback = 'steht ab jetzt still';
        if ('policy' in c) {
          try {
            c.policy = createPolicy('soldier');
            fallback = 'spielt ab jetzt als Soldat weiter';
          } catch (e) {
            c.policy = null;
          }
        }
        console.warn(`Bot ${c.tankId}: Fehler in der Steuerung (${err && err.message}) – ${fallback}.`);
      }
      if (this.tanks.has(c.tankId)) this.setInput(c.tankId, 0);
    }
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
    return startMessage(this);
  }

  /** Ein Simulationsschritt. */
  step(dt) {
    for (const c of this.controllers) this.tickController(c);
    this.time += dt;
    const t = this.time;

    for (const tank of this.tanks.values()) {
      if (!tank.connected) continue;
      if (!tank.alive) {
        if (t >= tank.respawnAt && this.mode.shouldRespawn(this, tank)) respawn(this, tank);
        continue;
      }
      updateTank(this, tank, dt);
    }
    separateTanks(this);
    updateBullets(this, dt);
    if (this.ended) return;
    updateMines(this);
    if (this.ended) return;
    updatePowerups(this);

    if (this.timeLimit !== null && t >= this.timeLimit) {
      this.finish('time');
      return;
    }

    this.tickCount++;
    if (this.tickCount % C.SEND_EVERY === 0) this.sendState();
    this.emit('tick');
  }

  // ------------------------------------------------------------------ Eingaben

  setInput(id, bits) {
    const tank = this.tanks.get(id);
    if (tank) tank.input = bits & 31;
  }

  /** Anwesende Menschen: verbundene menschliche Panzer plus Zuschauer. */
  humansPresent() {
    let n = this.spectators.size;
    for (const t of this.tanks.values()) if (t.connected && t.kind !== 'bot') n++;
    return n;
  }

  removePlayer(id) {
    if (this.spectators.delete(id)) {
      if (this.ended) return;
      const reason = this.mode.onPlayerLeft(this);
      if (reason) this.finish(reason);
      return;
    }
    const tank = this.tanks.get(id);
    if (!tank || !tank.connected) return;
    tank.connected = false;
    tank.alive = false;
    tank.input = 0;
    this.bullets = this.bullets.filter((b) => b.owner !== id);
    this.mines = this.mines.filter((m) => m.owner !== id);
    this.events.push(['leave', id, r1(tank.x), r1(tank.y)]);
    this.scoresDirty = true;
    if (this.ended) return;
    const reason = this.mode.onPlayerLeft(this);
    if (reason) this.finish(reason);
  }

  // ------------------------------------------------------------------ Wertung

  /** Fragt den Modus, ob das Spiel endet, und beendet es gegebenenfalls. */
  checkEnd() {
    if (this.ended) return;
    const reason = this.mode.checkEnd(this);
    if (reason) this.finish(reason);
  }

  finish(reason) {
    if (this.ended) return;
    this.ended = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // Letzten Zustand (inkl. Abschuss-Ereignis) noch senden
    this.sendState();
    const result = buildResult(this, reason);
    this.emit('end', result);
    this.onEnd(result);
  }

  // ------------------------------------------------------------------ Netzwerk

  sendScores() {
    this.scoresDirty = false;
    this.broadcast(scoresMessage(this));
  }

  sendState() {
    if (this.scoresDirty) this.sendScores();
    this.sendStateFn((viewerId) => stateFor(this, viewerId));
    this.events = [];
  }
}

module.exports = { Game };
