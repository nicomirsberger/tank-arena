/**
 * Room = Lobby + Verbindungsverwaltung.
 * Kennt alle WebSocket-Verbindungen, die beigetretenen Spieler,
 * die Einstellungen des Hosts und die laufende Partie.
 *
 * Phasen: 'lobby' -> 'game' -> 'results' -> 'lobby' ...
 */
const C = require('./constants');
const { Game } = require('./game');
const { availableLevels, loadModels, DEFAULT_MODELS_DIR } = require('./bots/levels');
const { createBotController } = require('./bots/factory');
const { getMode } = require('./game/modes');
const { mulberry32 } = require('./util/rng');
const { Recorder } = require('./recording/Recorder');
const path = require('path');

const DEFAULT_RECORD_DIR = path.join(__dirname, '..', 'data', 'recordings');

const OPEN = 1; // WebSocket.OPEN

function send(ws, obj) {
  if (ws.readyState === OPEN) ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
}

/** Entfernt Steuerzeichen, kürzt auf 16 Zeichen. */
function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, C.NAME_MAX);
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

class Room {
  constructor({ recordDir = DEFAULT_RECORD_DIR, modelsDir = DEFAULT_MODELS_DIR } = {}) {
    this.modelsDir = modelsDir;
    this.recordDir = recordDir;
    this.recorder = null;
    this.clients = new Set();   // alle offenen Verbindungen (auch ohne Namen)
    this.brainViewers = new Set(); // Verbindungen mit eingeschaltetem Bot-Gehirn (Taste B)
    this.players = new Map();   // id -> Spieler (Reihenfolge = Beitrittsreihenfolge)
    this.nextId = 1;
    this.phase = 'lobby';
    this.settings = { mode: 'ffa', winType: 'kills', kills: 10, minutes: 5, record: true };
    this.game = null;
    this.lastResult = null;
    this.joinUrl = null;  // z. B. http://192.168.1.23:3000 (setzt index.js)
    this.joinUrls = [];   // alle möglichen Adressen, beste zuerst
    this.models = {};     // geladene Bot-Modelle (Stufe -> Modell), siehe bots/levels.js
    this.loadModels();
    this.nextBotNo = 1;
  }

  /** Liest die Modelle neu ein (beim Serverstart und bei jedem Partiestart). */
  loadModels() {
    this.models = loadModels(this.modelsDir);
    return this.models;
  }

  /** Host ist immer der am längsten verbundene Mensch (Bots können nie Host sein). */
  get hostId() {
    for (const p of this.players.values()) if (p.kind === 'human') return p.id;
    return null;
  }

  humans() {
    return [...this.players.values()].filter((p) => p.kind === 'human');
  }

  bots() {
    return [...this.players.values()].filter((p) => p.kind === 'bot');
  }

  /** Alle, die in der Partie einen Panzer bekommen (Zuschauer nicht). */
  tankPlayers() {
    return [...this.players.values()].filter((p) => !p.spectator);
  }

  spectators() {
    return [...this.players.values()].filter((p) => p.spectator);
  }

  // ---------------------------------------------------------------- Verbindungen

  connect(ws) {
    this.clients.add(ws);
    ws.playerId = null;
    send(ws, { t: 'hello', phase: this.phase, joinUrl: this.joinUrl, joinUrls: this.joinUrls });
    ws.on('message', (data) => this.onMessage(ws, data));
    ws.on('close', () => this.disconnect(ws));
    ws.on('error', () => {});
  }

  disconnect(ws) {
    this.clients.delete(ws);
    if (this.brainViewers.delete(ws)) this.syncBrain();
    const p = this.players.get(ws.playerId);
    if (!p) return;
    this.players.delete(p.id);
    if (this.game) this.game.removePlayer(p.id); // beendet die Partie, wenn kein Mensch mehr übrig ist
    if (this.humans().length === 0) {
      // Kein Mensch mehr da: Bots verwerfen, Partie abbrechen, zurück in die Lobby
      for (const b of this.bots()) this.players.delete(b.id);
      this.stopGame();
      if (this.phase !== 'lobby') this.setPhase('lobby');
    }
    if (this.phase === 'lobby' && this.settings.mode === 'teams') this.balanceTeams();
    this.broadcastLobby();
  }

  onMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.t === 'join') return this.join(ws, msg.name);
    if (msg.t === 'ping') return send(ws, { t: 'pong', c: msg.c });

    const p = this.players.get(ws.playerId);
    if (!p) return;
    const isHost = p.id === this.hostId;

    switch (msg.t) {
      case 'input':
        if (this.game && !p.spectator) this.game.setInput(p.id, msg.k | 0);
        break;
      case 'spectate':
        if (this.phase === 'lobby') this.setSpectator(p, msg.on === true);
        break;
      case 'brain':
        if (msg.on === true) this.brainViewers.add(ws);
        else this.brainViewers.delete(ws);
        this.syncBrain();
        break;
      case 'color':
        this.changeColor(p, msg.color);
        break;
      case 'settings':
        if (isHost && this.phase === 'lobby') this.changeSettings(msg);
        break;
      case 'addBot':
        if (isHost && this.phase === 'lobby') this.addBot(ws, msg.level);
        break;
      case 'removeBot':
        if (isHost && this.phase === 'lobby') this.removeBot(msg.id);
        break;
      case 'botLevel':
        if (isHost && this.phase === 'lobby') this.setBotLevel(ws, msg.id, msg.level);
        break;
      case 'shuffle':
        if (isHost && this.phase === 'lobby' && this.settings.mode === 'teams') {
          this.shuffleTeams();
          this.broadcastLobby();
        }
        break;
      case 'start':
        if (isHost) this.startGame(ws);
        break;
      case 'toLobby':
        if (isHost && this.phase === 'results') {
          this.loadModels(); // frisch trainierte Stufen ohne Neustart freischalten
          this.setPhase('lobby');
          if (this.settings.mode === 'teams') this.balanceTeams();
          this.broadcastLobby();
        }
        break;
      default:
        break;
    }
  }

  /** Überträgt den Bot-Gehirn-Schalter auf die laufende Partie (an, solange mindestens ein Zuschauer es will). */
  syncBrain() {
    if (this.game) this.game.brainEnabled = this.brainViewers.size > 0;
  }

  // ---------------------------------------------------------------- Lobby

  join(ws, rawName) {
    if (ws.playerId) return;
    if (this.phase !== 'lobby') {
      return send(ws, { t: 'joinError', code: 'busy', msg: 'Spiel läuft, bitte warten.' });
    }
    const name = sanitizeName(rawName);
    if (!name) return send(ws, { t: 'joinError', msg: 'Bitte gib einen Namen ein.' });
    // Bei voller Lobby macht der zuletzt hinzugefügte Bot Platz – aber erst nach allen Prüfungen
    let evict = null;
    if (this.players.size >= C.MAX_PLAYERS) {
      const bots = this.bots();
      if (bots.length === 0) {
        return send(ws, { t: 'joinError', msg: 'Die Lobby ist voll (maximal 8 Spieler).' });
      }
      evict = bots[bots.length - 1];
    }
    const lower = name.toLocaleLowerCase('de');
    for (const other of this.players.values()) {
      if (other !== evict && other.name.toLocaleLowerCase('de') === lower) {
        return send(ws, { t: 'joinError', msg: 'Dieser Name ist schon vergeben.' });
      }
    }
    if (evict) this.players.delete(evict.id);
    const colorIndex = this.freeColor();

    const player = { id: this.nextId++, name, colorIndex, team: null, kind: 'human', spectator: false, ws };
    this.players.set(player.id, player);
    ws.playerId = player.id;
    if (this.settings.mode === 'teams') this.balanceTeams();
    send(ws, { t: 'joined', id: player.id, name });
    this.broadcastLobby();
  }

  freeColor() {
    const used = new Set([...this.players.values()].map((o) => o.colorIndex));
    let colorIndex = 0;
    while (used.has(colorIndex)) colorIndex++;
    return colorIndex;
  }

  botName(level, no) {
    return `Bot ${C.BOT_LEVEL_LABELS[level]} ${no}`;
  }

  nameTaken(name, except = null) {
    const lower = name.toLocaleLowerCase('de');
    for (const o of this.players.values()) {
      if (o !== except && o.name.toLocaleLowerCase('de') === lower) return true;
    }
    return false;
  }

  /** Prüft die Stufe; sendet sonst eine Fehlermeldung an den Host. */
  validLevel(ws, level) {
    if (typeof level === 'string' && availableLevels(this.models).includes(level)) return true;
    send(ws, { t: 'error', msg: 'Diese Stufe ist noch nicht trainiert.' });
    return false;
  }

  addBot(ws, level) {
    if (this.settings.mode === 'survival') {
      return send(ws, { t: 'error', msg: 'Im Überlebensmodus kommen die Bots in Wellen.' });
    }
    if (!this.validLevel(ws, level)) return;
    if (this.players.size >= C.MAX_PLAYERS) {
      return send(ws, { t: 'error', msg: 'Die Lobby ist voll (maximal 8 Spieler).' });
    }
    const no = this.nextBotNo++;
    const bot = {
      id: this.nextId++, name: this.botName(level, no), botNo: no, colorIndex: this.freeColor(),
      team: null, kind: 'bot', level, ws: null,
    };
    while (this.nameTaken(bot.name)) bot.name = this.botName(level, bot.botNo = this.nextBotNo++);
    this.players.set(bot.id, bot);
    if (this.settings.mode === 'teams') this.balanceTeams();
    this.broadcastLobby();
  }

  /** Schalter „Nur zuschauen“: kein Panzer, aber die Partie läuft weiter, solange man zuschaut. */
  setSpectator(p, on) {
    if (p.kind !== 'human' || p.spectator === on) return;
    if (on && this.settings.mode === 'survival') {
      return send(p.ws, { t: 'error', msg: 'Im Überlebensmodus kann man nicht nur zuschauen.' });
    }
    p.spectator = on;
    p.team = null;
    if (this.settings.mode === 'teams') this.balanceTeams();
    this.broadcastLobby();
  }

  removeBot(id) {
    const b = this.players.get(id);
    if (!b || b.kind !== 'bot') return;
    this.players.delete(id);
    if (this.settings.mode === 'teams') this.balanceTeams();
    this.broadcastLobby();
  }

  setBotLevel(ws, id, level) {
    const b = this.players.get(id);
    if (!b || b.kind !== 'bot' || !this.validLevel(ws, level)) return;
    b.level = level;
    const name = this.botName(level, b.botNo);
    if (!this.nameTaken(name, b)) b.name = name;
    this.broadcastLobby();
  }

  changeColor(p, color) {
    const idx = Number(color);
    if (this.phase !== 'lobby' || !Number.isInteger(idx) || idx < 0 || idx >= C.COLORS.length) return;
    for (const other of this.players.values()) {
      if (other !== p && other.colorIndex === idx) {
        return send(p.ws, { t: 'error', msg: 'Diese Farbe ist schon vergeben.' });
      }
    }
    p.colorIndex = idx;
    this.broadcastLobby();
  }

  changeSettings(msg) {
    const s = this.settings;
    const oldMode = s.mode;
    if (msg.mode === 'ffa' || msg.mode === 'teams' || msg.mode === 'survival') s.mode = msg.mode;
    if (msg.winType === 'kills' || msg.winType === 'time') s.winType = msg.winType;
    if (C.KILL_OPTIONS.includes(msg.kills)) s.kills = msg.kills;
    if (C.TIME_OPTIONS.includes(msg.minutes)) s.minutes = msg.minutes;
    if (typeof msg.record === 'boolean') s.record = msg.record;
    if (s.mode !== oldMode) {
      if (s.mode === 'teams') this.shuffleTeams();
      else for (const p of this.players.values()) p.team = null;
    }
    this.broadcastLobby();
  }

  /** Alle Spieler zufällig auf 2 möglichst gleich große Teams verteilen. */
  shuffleTeams() {
    for (const p of this.spectators()) p.team = null;
    const list = shuffle(this.tankPlayers());
    const half = Math.ceil(list.length / 2);
    // Bei ungerader Zahl zufällig entscheiden, welches Team größer ist
    const bigTeam = Math.random() < 0.5 ? 0 : 1;
    list.forEach((p, i) => { p.team = i < half ? bigTeam : 1 - bigTeam; });
  }

  /** Neue Spieler ins kleinere Team, nach Abgängen wieder ausgleichen. */
  balanceTeams() {
    const teams = [[], []];
    const unassigned = [];
    for (const p of this.spectators()) p.team = null;
    for (const p of this.tankPlayers()) {
      if (p.team === 0 || p.team === 1) teams[p.team].push(p);
      else unassigned.push(p);
    }
    for (const p of unassigned) {
      const t = teams[0].length < teams[1].length ? 0 : teams[1].length < teams[0].length ? 1 : (Math.random() < 0.5 ? 0 : 1);
      p.team = t;
      teams[t].push(p);
    }
    while (Math.abs(teams[0].length - teams[1].length) > 1) {
      const from = teams[0].length > teams[1].length ? 0 : 1;
      const idx = Math.floor(Math.random() * teams[from].length);
      const [moved] = teams[from].splice(idx, 1);
      moved.team = 1 - from;
      teams[1 - from].push(moved);
    }
  }

  lobbyState() {
    return {
      t: 'lobby',
      phase: this.phase,
      hostId: this.hostId,
      settings: { ...this.settings },
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, colorIndex: p.colorIndex, team: p.team, kind: p.kind, level: p.level || null,
        spectator: !!p.spectator,
      })),
      botLevels: C.BOT_LEVELS.map((id) => ({ id, label: C.BOT_LEVEL_LABELS[id], available: availableLevels(this.models).includes(id) })),
      minPlayers: getMode(this.settings.mode).minPlayers,
      colors: C.COLORS,
      teams: C.TEAMS,
      killOptions: C.KILL_OPTIONS,
      timeOptions: C.TIME_OPTIONS,
      maxPlayers: C.MAX_PLAYERS,
      joinUrl: this.joinUrl,
      joinUrls: this.joinUrls,
    };
  }

  broadcastLobby() {
    this.broadcastPlayers(this.lobbyState());
  }

  /** An alle beigetretenen Spieler senden (JSON nur einmal serialisieren). */
  broadcastPlayers(obj, isState = false) {
    const data = JSON.stringify(obj);
    for (const p of this.players.values()) {
      if (!p.ws) continue; // Bots haben keine Verbindung
      // Zustands-Updates bei vollem Sendepuffer überspringen (langsames WLAN)
      if (isState && p.ws.bufferedAmount > 256 * 1024) continue;
      send(p.ws, data);
    }
  }

  /** Zustand pro Spieler gefiltert senden (getarnte Gegner, fremde Minen). */
  sendStates(buildFor) {
    for (const p of this.players.values()) {
      if (!p.ws) continue;
      if (p.ws.bufferedAmount > 256 * 1024) continue;
      send(p.ws, JSON.stringify(buildFor(p.spectator ? null : p.id))); // Zuschauer sehen alles
    }
  }

  /** Phase setzen und auch wartende (noch nicht beigetretene) Clients informieren. */
  setPhase(phase) {
    this.phase = phase;
    const data = JSON.stringify({ t: 'phase', phase });
    for (const ws of this.clients) send(ws, data);
  }

  // ---------------------------------------------------------------- Partie

  startGame(ws) {
    if (this.phase !== 'lobby') return;
    this.loadModels();
    const mode = getMode(this.settings.mode);
    const survival = this.settings.mode === 'survival';
    if (survival && this.spectators().length) {
      return send(ws, { t: 'error', msg: 'Im Überlebensmodus kann man nicht nur zuschauen – bitte „Nur zuschauen“ ausschalten.' });
    }
    // Zuschauer zählen nicht als Spieler, aber als anwesender Mensch (Bots allein starten keine Partie)
    if (this.tankPlayers().length < mode.minPlayers || this.humans().length < mode.minHumans) {
      return send(ws, { t: 'error', msg: `Zum Starten werden mindestens ${mode.minPlayers} Spieler benötigt (Zuschauer zählen nicht).` });
    }
    if (this.settings.mode === 'teams') this.balanceTeams();
    // Im Überlebensmodus kommen die Bots in Wellen: Lobby-Bots bleiben außen vor
    const players = this.tankPlayers().filter((p) => !survival || p.kind === 'human').map((p) => ({
      id: p.id, name: p.name, colorIndex: p.colorIndex, team: this.settings.mode === 'teams' ? p.team : null,
      kind: p.kind, level: p.level,
    }));
    this.game = new Game({
      players,
      settings: { ...this.settings },
      broadcast: (msg, isState) => this.broadcastPlayers(msg, isState),
      onEnd: (result) => this.endGame(result),
      sendState: (buildFor) => this.sendStates(buildFor),
      models: this.models,
      spectators: this.spectators().map((p) => p.id),
    });
    this.syncBrain();
    for (const p of survival ? [] : this.bots()) {
      this.game.addController(createBotController(this.game, this.game.tanks.get(p.id), mulberry32((Math.random() * 2 ** 32) >>> 0)));
    }
    if (this.settings.record && this.recordDir) {
      this.recorder = new Recorder({ dir: this.recordDir, game: this.game, players, settings: { ...this.settings } }).start();
    }
    this.setPhase('game');
    this.game.start();
  }

  /** Laufende Partie abbrechen (ohne Ergebnis); die Aufzeichnung bleibt als gültiges JSONL bestehen. */
  stopGame() {
    if (this.game) this.game.stop();
    this.game = null;
    if (this.recorder) this.recorder.stop();
    this.recorder = null;
  }

  endGame(result) {
    this.game = null;
    this.recorder = null; // schließt sich selbst über das 'end'-Ereignis des Spiels
    this.lastResult = result;
    this.setPhase('results');
    this.broadcastPlayers(result);
  }
}

module.exports = { Room, sanitizeName };
