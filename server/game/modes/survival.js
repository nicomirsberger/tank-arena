/**
 * Modus "Überleben": Menschen (Team 0) gegen Wellen von Bots (Team 1).
 * Jeder Mensch hat SURVIVAL_LIVES Leben; Bots respawnen nicht. Ist eine Welle besiegt,
 * folgt eine kurze Pause (mit einem Power-up), dann kommt die nächste, stärkere Welle.
 * Zustand liegt in game.sv = { wave, lives: {id: n}, breakUntil, nextBotId }.
 * Wellen-Bots bekommen Ids oberhalb aller vorhandenen Panzer (mind. 1000), damit sie nie kollidieren.
 * Beim Wellenende wird zusätzlich das Spielereignis 'wave' ausgelöst (für den Recorder).
 */
const C = require('../../constants');
const { placeTank, shuffled } = require('../tanks');
const { spawnPowerup } = require('../powerups');
const { connectedHumans } = require('../util');
const levels = require('../../bots/levels');

const BOT_ID_BASE = 1000;
const MAX_ENEMIES = 7; // Panzer insgesamt wie bei 8 Spielern: Bots pro Welle <= 7 - Menschen

const isBot = (t) => t.kind === 'bot';

/** Stufe des i-ten Bots in Welle n (nur tatsächlich verfügbare Stufen). */
function waveLevel(n, i, available) {
  if (n <= 2) return 'rookie';
  if (n <= 4) return 'soldier';
  const pool = ['soldier', 'mirror', 'elite'].filter((l) => available.includes(l));
  return pool.length ? pool[(n + i) % pool.length] : 'soldier';
}

function botCount(n, humans) {
  return Math.max(1, Math.min(1 + n, MAX_ENEMIES - humans));
}

/** Startet Welle n: Bots auf den Startpunkten mit dem größten Abstand zu den Menschen. */
function spawnWave(game, n) {
  const sv = game.sv;
  sv.wave = n;
  sv.breakUntil = null;
  const humans = [...game.tanks.values()].filter((t) => !isBot(t) && t.connected && t.alive);
  const count = botCount(n, connectedHumans(game));
  const spawns = game.map.spawns
    .map((s) => ({ s, d: humans.length ? Math.min(...humans.map((h) => Math.hypot(h.x - s.x, h.y - s.y))) : 0 }))
    .sort((a, b) => b.d - a.d)
    .map((x) => x.s);
  const available = levels.availableLevels(game.models);
  const usedColors = new Set([...game.tanks.values()].filter((t) => !isBot(t)).map((t) => t.colorIndex));
  for (let i = 0; i < count; i++) {
    const level = waveLevel(n, i, available);
    const colorIndex = [...C.COLORS.keys()].reverse().find((c) => !usedColors.has(c)) ?? C.COLORS.length - 1;
    const tank = game.addTank({
      id: sv.nextBotId++,
      name: `Welle ${n} · ${C.BOT_LEVEL_LABELS[level]}`,
      colorIndex, team: 1, kind: 'bot', level,
    });
    placeTank(tank, spawns[i % spawns.length]);
    tank.protectedUntil = game.time + C.SPAWN_PROTECTION;
    game.addController(game.botFactory(game, tank));
    game.events.push(['join', tank.id, tank.name, tank.colorIndex, tank.team, tank.kind]);
  }
}

/** Je Tick: Welle besiegt -> Pause beginnen; Pause vorbei -> nächste Welle. */
function updateWaves(game) {
  const sv = game.sv;
  if (sv.breakUntil === null) {
    const botsAlive = [...game.tanks.values()].some((t) => isBot(t) && t.alive);
    if (botsAlive) return;
    for (const t of [...game.tanks.values()]) if (isBot(t)) game.deleteTank(t.id);
    sv.breakUntil = game.time + C.SURVIVAL_BREAK;
    game.events.push(['wave', sv.wave + 1, C.SURVIVAL_BREAK]);
    game.emit('wave', sv.wave + 1, C.SURVIVAL_BREAK);
    spawnPowerup(game);
  } else if (game.time >= sv.breakUntil) {
    spawnWave(game, sv.wave + 1);
  }
}

/** Alle verbundenen Menschen ohne Leben (oder keiner mehr da)? */
function allHumansOut(game) {
  for (const t of game.tanks.values()) {
    if (!isBot(t) && t.connected && game.sv.lives[t.id] > 0) return false;
  }
  return true;
}

module.exports = {
  name: 'survival',
  minHumans: 1,
  minPlayers: 1,

  setup(game) {
    game.sv = { wave: 0, lives: {}, breakUntil: null, nextBotId: Math.max(BOT_ID_BASE, ...[...game.tanks.keys()].map((id) => id + 1)) };
    game.timeLimit = null;
    game.nextPowerupAt = Infinity; // Power-ups gibt es nur in den Wellenpausen
    for (const t of game.tanks.values()) {
      t.team = 0;
      game.sv.lives[t.id] = C.SURVIVAL_LIVES;
    }
    game.on('tick', () => updateWaves(game));
  },

  /** Menschen verteilt auf den Startpunkten, Welle 1 auf den entferntesten. */
  initialSpawn(game) {
    const humans = [...game.tanks.values()].filter((t) => !isBot(t));
    const spawns = shuffled(game, game.map.spawns);
    humans.forEach((t, i) => placeTank(t, spawns[i % spawns.length]));
    spawnWave(game, 1);
  },

  /** Kein Friendly Fire zwischen Menschen und zwischen Bots (eigene Abpraller bleiben gefährlich). */
  canDamage(game, shooter, victim) {
    return !(shooter && victim.id !== shooter.id && victim.team === shooter.team);
  },

  onKill(game, victim, killer) {
    if (isBot(victim)) {
      if (killer && !isBot(killer)) killer.kills++;
    } else {
      game.sv.lives[victim.id] = Math.max(0, (game.sv.lives[victim.id] || 0) - 1);
    }
  },

  shouldRespawn(game, tank) {
    return !isBot(tank) && game.sv.lives[tank.id] > 0;
  },

  checkEnd(game) {
    return allHumansOut(game) ? 'survival' : null;
  },

  onPlayerLeft(game) {
    return allHumansOut(game) ? 'survival' : null;
  },

  /** Nur Menschen in der Rangliste; erreichte Welle im Ergebnis. */
  decorateResult(game, result) {
    result.ranking = result.ranking.filter((r) => !isBot(game.tanks.get(r.id) || { kind: 'bot' }));
    result.waves = game.sv.wave;
    result.winner = { type: 'survival', waves: game.sv.wave };
  },
};
