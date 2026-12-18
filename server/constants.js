/**
 * Zentrale Spielkonstanten. Alle Längen in logischen Arena-Pixeln,
 * alle Zeiten in Sekunden (sofern nicht anders angegeben).
 */
module.exports = {
  // Takt
  TICK_RATE: 60,          // Simulationsschritte pro Sekunde
  SEND_EVERY: 2,          // jeder 2. Tick wird gesendet => 30 Updates/s

  // Arena (feste logische Größe, wird im Client skaliert)
  ARENA_W: 1600,
  ARENA_H: 900,
  CELL: 50,               // Rastergröße für Hindernisse
  COLS: 32,               // 1600 / 50
  ROWS: 18,               // 900 / 50

  // Panzer
  TANK_RADIUS: 19,
  TANK_SPEED: 180,        // px/s vorwärts
  TANK_REVERSE_FACTOR: 0.65,
  TANK_TURN_SPEED: 3.1,   // rad/s
  BARREL_LENGTH: 30,

  // Kugeln
  BULLET_SPEED: 460,
  BULLET_RADIUS: 5,
  BULLET_LIFETIME: 3.2,
  BULLET_MAX_BOUNCES: 1,  // prallt genau einmal ab
  FIRE_COOLDOWN: 0.38,
  MAX_BULLETS: 3,

  // Power-ups
  POWERUP_TYPES: ['shield', 'rapid', 'speed', 'ricochet', 'mine', 'cloak'],
  POWERUP_FIRST: 6,       // erstes Power-up nach 6 s
  POWERUP_INTERVAL: 10,
  POWERUP_MAX: 3,
  POWERUP_DURATION: 8,
  POWERUP_RADIUS: 16,
  RAPID_COOLDOWN: 0.14,
  RAPID_MAX_BULLETS: 6,
  SPEED_FACTOR: 1.5,
  RICOCHET_BOUNCES: 3,    // Abpraller einer Kugel mit Abprall-Power-up
  MINES_PER_PICKUP: 3,
  MINE_ARM_TIME: 1,       // Minen sind erst nach 1 s scharf
  MINE_LIFETIME: 20,
  MINE_RADIUS: 10,
  MINE_SHIMMER_DIST: 80,  // fremde Minen flimmern nur in dieser Nähe
  CLOAK_DURATION: 5,
  CLOAK_REVEAL: 0.5,      // Schuss enttarnt kurz

  // Respawn
  RESPAWN_TIME: 3,
  SPAWN_PROTECTION: 2,

  // Eingabe-Bits (müssen mit dem Client übereinstimmen)
  KEY_LEFT: 1,
  KEY_RIGHT: 2,
  KEY_UP: 4,
  KEY_DOWN: 8,
  KEY_FIRE: 16,

  // Bots
  BOT_LEVELS: ['rookie', 'soldier', 'mirror', 'elite', 'adaptive'],
  BOT_LEVEL_LABELS: { rookie: 'Rookie', soldier: 'Soldat', mirror: 'Spiegel', elite: 'Elite', adaptive: 'Adaptiv' },
  BOT_DECIDE_EVERY: 6,    // Bots entscheiden alle 6 Ticks (100 ms)

  // Überlebensmodus
  SURVIVAL_LIVES: 3,
  SURVIVAL_BREAK: 5,      // Sekunden Pause zwischen den Wellen

  // Lobby
  MAX_PLAYERS: 8,
  NAME_MAX: 16,
  KILL_OPTIONS: [5, 10, 15, 20, 30],
  TIME_OPTIONS: [3, 5, 10],

  // 8 gut unterscheidbare Spielerfarben (Index 0 = Rot = Spieler 1)
  COLORS: [
    { name: 'Rot', hex: '#ff4d5e' },
    { name: 'Blau', hex: '#4d84ff' },
    { name: 'Grün', hex: '#35d07f' },
    { name: 'Gelb', hex: '#ffd23f' },
    { name: 'Lila', hex: '#a66bff' },
    { name: 'Pink', hex: '#ff66c4' },
    { name: 'Weiß', hex: '#eef2f8' },
    { name: 'Braun', hex: '#c08552' },
  ],
  TEAMS: [
    { name: 'Cyan', hex: '#22d3ee' },
    { name: 'Orange', hex: '#ff9a2e' },
  ],
};
