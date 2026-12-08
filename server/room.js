/**
 * Room = Lobby + Verbindungsverwaltung.
 * Kennt alle WebSocket-Verbindungen, die beigetretenen Spieler,
 * die Einstellungen des Hosts und die laufende Partie.
 *
 * Phasen: 'lobby' -> 'game' -> 'results' -> 'lobby' ...
 */
const C = require('./constants');
const { Game } = require('./game');
const { createBot, mlAvailable, DIFFICULTY } = require('./bots');

/** Namen für Bots (NATO-Alphabet), der erste freie wird vergeben. */
const BOT_NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliett',
  'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform',
  'Victor', 'Whiskey', 'X-Ray', 'Yankee', 'Zulu'];

const OPEN = 1; // WebSocket.OPEN

function send(ws, obj) {
  if (ws && ws.readyState === OPEN) ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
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
  constructor() {
    this.clients = new Set();   // alle offenen Verbindungen (auch ohne Namen)
    this.players = new Map();   // id -> Spieler (Reihenfolge = Beitrittsreihenfolge)
    this.nextId = 1;
    this.phase = 'lobby';
    this.settings = { mode: 'ffa', winType: 'kills', kills: 10, minutes: 5 };
    this.game = null;
    this.lastResult = null;
    this.joinUrl = null;  // z. B. http://192.168.1.23:3000 (setzt index.js)
    this.joinUrls = [];   // alle möglichen Adressen, beste zuerst
  }

  /** Host ist immer der am längsten verbundene menschliche Spieler (nie ein Bot). */
  get hostId() {
    for (const p of this.players.values()) if (!p.bot) return p.id;
    return null;
  }

  /** Anzahl menschlicher Spieler (ohne Bots). */
  humanCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot) n++;
    return n;
  }

  /** Alle Bots aus der Lobby entfernen. */
  removeAllBots() {
    for (const p of [...this.players.values()]) if (p.bot) this.players.delete(p.id);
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
    const p = this.players.get(ws.playerId);
    if (!p) return;
    this.players.delete(p.id);
    if (this.game) this.game.removePlayer(p.id);
    // Kein Mensch mehr da: Bots entfernen, Partie abbrechen, zurück zur Lobby
    if (this.humanCount() === 0) {
      this.removeAllBots();
      if (this.game) {
        this.game.stop();
        this.game = null;
      }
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
        if (this.game) this.game.setInput(p.id, msg.k | 0);
        break;
      case 'color':
        this.changeColor(p, msg.color);
        break;
      case 'settings':
        if (isHost && this.phase === 'lobby') this.changeSettings(msg);
        break;
      case 'shuffle':
        if (isHost && this.phase === 'lobby' && this.settings.mode === 'teams') {
          this.shuffleTeams();
          this.broadcastLobby();
        }
        break;
      case 'addBot':
        if (isHost && this.phase === 'lobby') this.addBot(ws, msg);
        break;
      case 'removeBot':
        if (isHost && this.phase === 'lobby') this.removeBot(msg.id);
        break;
      case 'start':
        if (isHost) this.startGame(ws);
        break;
      case 'toLobby':
        if (isHost && this.phase === 'results') {
          this.setPhase('lobby');
          if (this.settings.mode === 'teams') this.balanceTeams();
          this.broadcastLobby();
        }
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------- Lobby

  join(ws, rawName) {
    if (ws.playerId) return;
    if (this.phase !== 'lobby') {
      return send(ws, { t: 'joinError', code: 'busy', msg: 'Spiel läuft, bitte warten.' });
    }
    const name = sanitizeName(rawName);
    if (!name) return send(ws, { t: 'joinError', msg: 'Bitte gib einen Namen ein.' });
    if (this.players.size >= C.MAX_PLAYERS) {
      return send(ws, { t: 'joinError', msg: 'Die Lobby ist voll (maximal 8 Spieler).' });
    }
    const lower = name.toLocaleLowerCase('de');
    for (const other of this.players.values()) {
      if (other.name.toLocaleLowerCase('de') === lower) {
        return send(ws, { t: 'joinError', msg: 'Dieser Name ist schon vergeben.' });
      }
    }
    const player = { id: this.nextId++, name, colorIndex: this.freeColor(), team: null, bot: null, ws };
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

  /** Host fügt einen Bot hinzu: { kind: 'rule'|'ml', difficulty: 'easy'|'medium'|'hard' } */
  addBot(ws, msg) {
    const kind = msg.kind;
    if (kind !== 'rule' && kind !== 'ml') return;
    if (kind === 'ml' && !mlAvailable()) {
      return send(ws, { t: 'error', msg: 'KI-Modell nicht gefunden – erst trainieren (siehe README).' });
    }
    if (this.players.size >= C.MAX_PLAYERS) {
      return send(ws, { t: 'error', msg: `Die Lobby ist voll (maximal ${C.MAX_PLAYERS} Spieler).` });
    }
    const difficulty = kind === 'rule' ? (DIFFICULTY[msg.difficulty] ? msg.difficulty : 'medium') : null;
    const taken = new Set([...this.players.values()].map((o) => o.name.toLocaleLowerCase('de')));
    let name = null;
    for (let i = 0; !name; i++) {
      const base = 'Bot ' + BOT_NAMES[i % BOT_NAMES.length] + (i >= BOT_NAMES.length ? ' ' + (Math.floor(i / BOT_NAMES.length) + 1) : '');
      if (!taken.has(base.toLocaleLowerCase('de'))) name = base;
    }
    const bot = { id: this.nextId++, name, colorIndex: this.freeColor(), team: null, bot: { kind, difficulty }, ws: null };
    this.players.set(bot.id, bot);
    if (this.settings.mode === 'teams') this.balanceTeams();
    this.broadcastLobby();
  }

  removeBot(id) {
    const p = this.players.get(Number(id));
    if (!p || !p.bot) return;
    this.players.delete(p.id);
    if (this.settings.mode === 'teams') this.balanceTeams();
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
    if (msg.mode === 'ffa' || msg.mode === 'teams') s.mode = msg.mode;
    if (msg.winType === 'kills' || msg.winType === 'time') s.winType = msg.winType;
    if (C.KILL_OPTIONS.includes(msg.kills)) s.kills = msg.kills;
    if (C.TIME_OPTIONS.includes(msg.minutes)) s.minutes = msg.minutes;
    if (s.mode !== oldMode) {
      if (s.mode === 'teams') this.shuffleTeams();
      else for (const p of this.players.values()) p.team = null;
    }
    this.broadcastLobby();
  }

  /** Alle Spieler zufällig auf 2 möglichst gleich große Teams verteilen. */
  shuffleTeams() {
    const list = shuffle([...this.players.values()]);
    const half = Math.ceil(list.length / 2);
    // Bei ungerader Zahl zufällig entscheiden, welches Team größer ist
    const bigTeam = Math.random() < 0.5 ? 0 : 1;
    list.forEach((p, i) => { p.team = i < half ? bigTeam : 1 - bigTeam; });
  }

  /** Neue Spieler ins kleinere Team, nach Abgängen wieder ausgleichen. */
  balanceTeams() {
    const teams = [[], []];
    const unassigned = [];
    for (const p of this.players.values()) {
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
        id: p.id, name: p.name, colorIndex: p.colorIndex, team: p.team,
        bot: p.bot ? { kind: p.bot.kind, difficulty: p.bot.difficulty } : null,
      })),
      mlAvailable: mlAvailable(),
      difficulties: Object.keys(DIFFICULTY),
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

  /** Phase setzen und auch wartende (noch nicht beigetretene) Clients informieren. */
  setPhase(phase) {
    this.phase = phase;
    const data = JSON.stringify({ t: 'phase', phase });
    for (const ws of this.clients) send(ws, data);
  }

  // ---------------------------------------------------------------- Partie

  startGame(ws) {
    if (this.phase !== 'lobby') return;
    const min = this.settings.mode === 'teams' ? 4 : 2;
    if (this.players.size < min) {
      return send(ws, { t: 'error', msg: `Zum Starten werden mindestens ${min} Spieler benötigt.` });
    }
    if (this.settings.mode === 'teams') this.balanceTeams();
    const controllers = new Map();
    for (const p of this.players.values()) {
      if (p.bot) controllers.set(p.id, createBot(p.bot.kind, { difficulty: p.bot.difficulty || undefined }));
    }
    const players = [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, colorIndex: p.colorIndex, team: this.settings.mode === 'teams' ? p.team : null,
    }));
    this.game = new Game({
      players,
      settings: { ...this.settings },
      broadcast: (msg, isState) => this.broadcastPlayers(msg, isState),
      onEnd: (result) => this.endGame(result),
      controllers,
    });
    this.setPhase('game');
    this.game.start();
  }

  endGame(result) {
    this.game = null;
    this.lastResult = result;
    this.setPhase('results');
    this.broadcastPlayers(result);
  }
}

module.exports = { Room, sanitizeName };
