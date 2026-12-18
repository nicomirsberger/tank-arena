/**
 * Match-Recorder: schreibt jede Partie als JSONL (eine JSON-Zeile pro Eintrag).
 * VERTRAG MIT PYTHON (ml/tankml/io.py): Zeilentypen header, snap, sample, event, result.
 * Snapshots speichern Positionen, Zeiten, lastShot und Timer-Reste ungerundet (voller Float), damit refeaturize
 * dieselben Merkmale rekonstruiert. Winkel ebenso (Strahlen entlang von Wandkanten reagieren sonst anders).
 * Zeiten in Snapshots sind verbleibende Sekunden (0 = abgelaufen), damit Python den Zustand
 * wieder in ein Spielobjekt zurückbauen und dieselben Merkmale berechnen kann.
 * Schreibfehler werden einmal gemeldet; die Partie läuft immer weiter.
 */
const fs = require('fs');
const path = require('path');
const C = require('../constants');
const { buildView } = require('../bots/view');
const { extractFeatures, FEATURE_NAMES, FEATURES_VERSION } = require('../bots/features');
const { bitsToAction } = require('../bots/actions');

const FORMAT_VERSION = 1;
const r3 = (v) => Math.round(v * 1000) / 1000;
const r4 = (v) => Math.round(v * 10000) / 10000;
const pad = (n) => String(n).padStart(2, '0');

function stamp(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

class Recorder {
  constructor({ dir, file, game, players, settings, sampleEvery = 6, clock = Date }) {
    this.dir = dir;
    this.fixedFile = file || null; // expliziter Dateipfad (Headless-Runner); sonst Name aus Datum + Modus
    this.game = game;
    this.players = players;
    this.settings = settings;
    this.sampleEvery = sampleEvery;
    this.clock = clock;
    this.stream = null;
    this.failed = false;
    this.stopped = false;
    this.file = null;
    this.done = Promise.resolve();
  }

  warn(err) {
    if (this.failed) return;
    this.failed = true;
    console.warn('Aufzeichnung fehlgeschlagen:', err && err.message ? err.message : err);
  }

  write(obj) {
    if (this.failed || !this.stream) return;
    try {
      this.stream.write(JSON.stringify(obj) + '\n');
    } catch (err) {
      this.warn(err);
    }
  }

  start() {
    const g = this.game;
    const startedAt = new Date(this.clock.now());
    try {
      let file = this.fixedFile;
      if (file) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
      } else {
        fs.mkdirSync(this.dir, { recursive: true });
        const base = `${stamp(startedAt)}_${this.settings.mode}`;
        file = path.join(this.dir, base + '.jsonl');
        for (let n = 2; fs.existsSync(file); n++) file = path.join(this.dir, `${base}_${n}.jsonl`);
      }
      this.file = file;
      this.stream = fs.createWriteStream(file, { flags: this.fixedFile ? 'w' : 'a' });
      this.stream.on('error', (err) => this.warn(err));
    } catch (err) {
      this.warn(err);
      return this;
    }
    this.write({
      type: 'header', version: FORMAT_VERSION, featuresVersion: FEATURES_VERSION, featureNames: FEATURE_NAMES,
      settings: { ...this.settings }, startedAt: startedAt.toISOString(),
      map: { grid: g.map.grid, spawns: g.map.spawns },
      players: this.players.map((p) => ({
        id: p.id, name: p.name, kind: p.kind || 'human', level: p.level || null,
        team: p.team ?? null, colorIndex: p.colorIndex,
      })),
      consts: { TICK_RATE: C.TICK_RATE, sampleEvery: this.sampleEvery },
    });
    g.on('tick', () => this.onTick());
    g.on('kill', (victim, killer) => this.event('kill', {
      victim: victim.id, killer: killer ? killer.id : null, x: r3(victim.x), y: r3(victim.y),
    }));
    g.on('pick', (tank, type) => this.event('pick', { tank: tank.id, type }));
    g.on('shot', (tank, bullet) => this.event('shot', { tank: tank.id, bullet: bullet.id }));
    g.on('spawn', (tank) => this.event('spawn', { tank: tank.id, x: r3(tank.x), y: r3(tank.y) }));
    g.on('wave', (wave, breakSeconds) => this.event('wave', { wave, breakSeconds }));
    g.on('end', (result) => this.stop(result));
    return this;
  }

  event(name, data) {
    if (this.stopped) return;
    this.write({ type: 'event', t: r3(this.game.time), name, data });
  }

  onTick() {
    if (this.stopped || this.game.tickCount % this.sampleEvery !== 0) return;
    const g = this.game;
    const t = r3(g.time);
    this.write(this.snapshot(g.time));
    const prevKeys = this.prevKeys || new Map(); // Tasten je Panzer aus der vorherigen Abtastrunde
    this.prevKeys = new Map();
    for (const tank of g.tanks.values()) {
      if (!tank.alive || tank.connected === false) continue;
      let feat;
      try {
        feat = Array.from(extractFeatures(buildView(g, tank.id), prevKeys.get(tank.id) || 0), r4); // -> normales Array
      } catch (err) {
        this.warn(err);
        return;
      }
      this.write({
        type: 'sample', t, tank: tank.id, kind: tank.kind, level: tank.level || null, name: tank.name,
        action: bitsToAction(tank.input), keys: tank.input, feat,
      });
      this.prevKeys.set(tank.id, tank.input);
    }
  }

  snapshot(t) {  // t: ungerundete Spielzeit
    const g = this.game;
    const rem = (until) => Math.max(0, (until || 0) - g.time);
    return {
      type: 'snap', t, tick: g.tickCount,
      tanks: [...g.tanks.values()].map((k) => ({
        id: k.id, name: k.name, kind: k.kind, level: k.level || null, team: k.team ?? null,
        x: k.x, y: k.y, angle: k.angle, alive: !!k.alive,
        protected: rem(k.protectedUntil), shield: rem(k.shieldUntil), rapid: rem(k.rapidUntil),
        speed: rem(k.speedUntil), ricochet: rem(k.ricochetUntil), cloak: rem(k.cloakUntil),
        mines: k.mines || 0, revealed: rem(k.revealedUntil), kills: k.kills, deaths: k.deaths,
        lastShot: k.lastShot,
      })),
      bullets: g.bullets.map((b) => ({
        id: b.id, owner: b.owner, team: b.team ?? null, x: b.x, y: b.y, vx: b.vx, vy: b.vy,
        bounces: b.bounces, maxBounces: b.maxBounces,
      })),
      powerups: g.powerups.map((p) => ({ id: p.id, x: p.x, y: p.y, type: p.type })),
      mines: (g.mines || []).map((m) => ({
        id: m.id, owner: m.owner, team: m.team ?? null, x: m.x, y: m.y,
        armed: g.time - m.born >= C.MINE_ARM_TIME,
      })),
    };
  }

  /** Schließt die Datei (optional mit Ergebniszeile). Mehrfacher Aufruf ist harmlos. */
  stop(result) {
    if (this.stopped) return this.done;
    this.stopped = true;
    if (result) this.write({ type: 'result', ...result });
    const stream = this.stream;
    if (!stream || stream.destroyed) return this.done;
    this.done = new Promise((resolve) => {
      stream.once('close', resolve);
      stream.end();
    });
    return this.done;
  }
}

module.exports = { Recorder };
