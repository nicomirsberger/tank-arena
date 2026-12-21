/**
 * Einstiegspunkt: HTTP-Server für die Client-Dateien + WebSocket-Server.
 * Start: `npm start`  (Port über Umgebungsvariable PORT änderbar, Standard 3000)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const { Room } = require('./room');

const C = require('./constants');

const CLIENT_DIR = path.join(__dirname, '..', 'client');
const DEFAULT_REPLAY_DIR = path.join(__dirname, '..', 'data', 'replays');
const REPLAY_FILE_RE = /^[\w.-]+\.jsonl$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

/** Liefert statische Dateien aus dem client-Ordner aus (ohne Express). */
function serveStatic(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (e) {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.normalize(path.join(CLIENT_DIR, urlPath));
  // Schutz gegen "../"-Pfade
  if (!filePath.startsWith(CLIENT_DIR + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Nicht gefunden');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

/** Liefert models/progress.json (Auswertung aus Python); ohne Datei 404 mit JSON-Hinweis. */
function serveProgress(modelsDir, res) {
  fs.readFile(path.join(modelsDir, 'progress.json'), (err, data) => {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (err) {
      res.writeHead(404, headers);
      return res.end(JSON.stringify({ message: 'Noch keine Auswertung vorhanden.' }));
    }
    res.writeHead(200, headers);
    res.end(data);
  });
}

// ------------------------------------------------------------------ Replays

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

/** Liest höchstens `max` Bytes ab `pos` (asynchron, Datei wird wieder geschlossen). */
async function readChunk(file, pos, max) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(max);
    const { bytesRead } = await fh.read(buf, 0, max, pos);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

/** Kopfzeile lesen; Dauer aus der Ergebniszeile, sonst aus dem letzten Snapshot (nur Dateiende lesen). */
async function describeRecording(file, size) {
  let head = await readChunk(file, 0, Math.min(size, 256 * 1024));
  const nl = head.indexOf('\n');
  if (nl >= 0) head = head.slice(0, nl);
  const header = JSON.parse(head);
  if (!header || header.type !== 'header') return null;
  const tailStart = Math.max(0, size - 256 * 1024);
  const lines = (await readChunk(file, tailStart, size - tailStart)).split('\n');
  let durationS = 0;
  for (let i = lines.length - 1; i >= (tailStart > 0 ? 1 : 0); i--) { // erste Zeile kann abgeschnitten sein
    const line = lines[i].trim();
    if (!line) continue;
    let obj;
    try { obj = JSON.parse(line); } catch (e) { continue; } // halbe Zeile (laufende Aufnahme)
    if (obj.type === 'result' && Number.isFinite(obj.duration)) { durationS = obj.duration; break; }
    if (obj.type === 'snap' && Number.isFinite(obj.t)) { durationS = obj.t; break; }
  }
  return {
    mode: (header.settings && header.settings.mode) || 'ffa',
    startedAt: header.startedAt || null,
    players: (header.players || []).map((p) => p.name),
    durationS: Math.round(durationS * 10) / 10,
  };
}

/**
 * Alle Aufnahmen beider Quellen, neueste zuerst. Nur echte Dateien (keine Symlinks); fehlende Ordner und
 * kaputte Dateien werden übersprungen. `cache` (Pfad -> {mtimeMs, size, info}) verhindert, dass unveränderte
 * Dateien bei jeder Anfrage neu gelesen werden.
 */
async function listRecordings(sources, cache) {
  const list = [];
  const seen = new Set();
  for (const [source, dir] of Object.entries(sources)) {
    if (!dir) continue;
    let names;
    try { names = await fs.promises.readdir(dir); } catch (e) { continue; }
    for (const file of names) {
      if (!REPLAY_FILE_RE.test(file)) continue;
      const full = path.join(dir, file);
      try {
        const st = await fs.promises.lstat(full);
        if (!st.isFile()) continue; // Symlinks, Ordner usw. nie
        seen.add(full);
        let hit = cache.get(full);
        if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) {
          let info = null;
          try { info = await describeRecording(full, st.size); } catch (e) { /* unlesbar: nicht anzeigen */ }
          hit = { mtimeMs: st.mtimeMs, size: st.size, info };
          cache.set(full, hit);
        }
        if (hit.info) list.push({ file, source, ...hit.info });
      } catch (e) { /* Datei verschwunden: überspringen */ }
    }
  }
  for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
  const key = (e) => e.startedAt || '';
  list.sort((a, b) => (key(b) > key(a) ? 1 : key(b) < key(a) ? -1 : a.file.localeCompare(b.file)));
  return list;
}

/** GET /api/recordings/<source>/<file>: nur exakt ein Dateiname aus einer der zwei Quellen, nur echte Dateien. */
async function serveRecording(sources, rawRest, res) {
  const parts = rawRest.split('/');
  let source;
  let file;
  try {
    if (parts.length !== 2) throw new Error('Pfad');
    [source, file] = parts.map(decodeURIComponent);
  } catch (e) {
    return sendJson(res, 400, { message: 'Ungültiger Pfad.' });
  }
  if (!Object.prototype.hasOwnProperty.call(sources, source) || !REPLAY_FILE_RE.test(file)) {
    return sendJson(res, 400, { message: 'Ungültiger Pfad.' });
  }
  const dir = sources[source];
  if (!dir) return sendJson(res, 404, { message: 'Nicht gefunden.' });
  const full = path.join(dir, file);
  try {
    const st = await fs.promises.lstat(full);
    if (!st.isFile()) return sendJson(res, 404, { message: 'Nicht gefunden.' }); // Symlink -> 404
    const data = await fs.promises.readFile(full);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    sendJson(res, 404, { message: 'Nicht gefunden.' });
  }
}

/** Feste Werte, die der Replay-Player zum Zeichnen braucht (wie in der Startnachricht). */
function replayMeta() {
  return {
    arena: { w: C.ARENA_W, h: C.ARENA_H, cell: C.CELL },
    colors: C.COLORS,
    teams: C.TEAMS,
    powerupTypes: C.POWERUP_TYPES,
    consts: { tankRadius: C.TANK_RADIUS, bulletRadius: C.BULLET_RADIUS, mineRadius: C.MINE_RADIUS, tickRate: C.TICK_RATE },
  };
}

/** Alle IPv4-Adressen im lokalen Netz (für die Startausgabe). */
function lanAddresses() {
  const result = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const info of list || []) {
      const v4 = info.family === 'IPv4' || info.family === 4;
      if (!v4 || info.internal) continue;
      // 169.254.x.x = Selbstzuweisung ohne Router -> für Mitspieler nutzlos
      if (info.address.startsWith('169.254.')) continue;
      result.push({ name, address: info.address, score: addressScore(name, info.address) });
    }
  }
  // Beste Adresse zuerst (echtes WLAN/LAN vor VPN, Docker, Internetfreigabe ...)
  result.sort((a, b) => b.score - a.score);
  return result;
}

/** Bewertet, wie wahrscheinlich eine Adresse die richtige fürs WLAN ist. */
function addressScore(name, address) {
  let score = 0;
  const [a, b] = address.split('.').map(Number);
  const privateLan = a === 192 && b === 168 || a === 10 || (a === 172 && b >= 16 && b <= 31);
  if (privateLan) score += 10;
  if (a === 100 && b >= 64 && b <= 127) score -= 5; // Carrier-NAT / Tailscale
  // Virtuelle Schnittstellen: VPN, Docker, VMs, Internetfreigabe, AirDrop ...
  if (/^(utun|tun|tap|ppp|ipsec|wg|tailscale|zt|bridge|vmnet|vboxnet|docker|veth|br-|awdl|llw|anpi|gif|stf|ap\d)/i.test(name)) score -= 20;
  if (/^en\d/.test(name)) score += 5;        // macOS: en0 = WLAN (MacBook), en1.. = weitere
  if (name === 'en0') score += 3;
  if (/^(wlan|wl|eth)/i.test(name)) score += 4; // Linux/Windows-Namen
  return score;
}

/**
 * Erzeugt und startet den Server.
 * @param {string} [opts.modelsDir] Ordner mit mirror.json / elite.json (Standard models/)
 * @param {string|null} [opts.recordDir] Ordner für Aufzeichnungen (Standard data/recordings, null = aus)
 * @param {string|null} [opts.replayDir] Ordner mit Showcase-Replays (Standard data/replays, null = keiner)
 * @returns {Promise<{port:number, room:Room, close:Function}>}
 */
function createServer({ port = 3000, host = '0.0.0.0', onRemoteClient = null, recordDir, modelsDir, replayDir = DEFAULT_REPLAY_DIR } = {}) {
  const room = new Room({
    ...(recordDir === undefined ? {} : { recordDir }),
    ...(modelsDir === undefined ? {} : { modelsDir }),
  });
  // Replay-Quellen: Aufzeichnungen des Servers und Showcase-Replays (record_showcase.py)
  const replaySources = () => ({ recordings: room.recordDir, replays: replayDir });
  const recordingCache = new Map(); // Pfad -> {mtimeMs, size, info}
  // Diagnose: meldet, sobald ein anderes Gerät den Server erreicht
  const seen = new Set();
  const noteClient = (socket) => {
    if (!onRemoteClient || !socket) return;
    const ip = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (!ip || ip === '127.0.0.1' || ip === '::1' || seen.has(ip)) return;
    seen.add(ip);
    onRemoteClient(ip);
  };
  const httpServer = http.createServer((req, res) => {
    noteClient(req.socket);
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/data/progress.json') return serveProgress(room.modelsDir, res);
    if (pathname === '/api/recordings') {
      listRecordings(replaySources(), recordingCache)
        .then((list) => sendJson(res, 200, list))
        .catch(() => sendJson(res, 500, { message: 'Liste nicht lesbar.' }));
      return undefined;
    }
    if (pathname.startsWith('/api/recordings/')) {
      serveRecording(replaySources(), pathname.slice('/api/recordings/'.length), res);
      return undefined;
    }
    if (pathname === '/api/replay-meta') return sendJson(res, 200, replayMeta());
    if (pathname === '/progress') req.url = '/progress.html';
    if (pathname === '/replay') req.url = '/replay.html';
    serveStatic(req, res);
  });
  const wss = new WebSocketServer({ server: httpServer, maxPayload: 4096 });
  // Fehler wie "Port belegt" behandelt der HTTP-Server (siehe unten), hier nur nicht abstürzen
  wss.on('error', () => {});
  wss.on('connection', (ws) => {
    // Nagle-Algorithmus aus: kleine Pakete sofort senden (geringere Latenz)
    if (ws._socket && ws._socket.setNoDelay) ws._socket.setNoDelay(true);
    room.connect(ws);
  });

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => {
      const actualPort = httpServer.address().port;
      // Adresse für Mitspieler (wird in der Lobby angezeigt)
      const addrs = lanAddresses();
      room.joinUrls = addrs.map((a) => `http://${a.address}:${actualPort}`);
      room.joinUrl = room.joinUrls[0] || null;
      resolve({
        port: actualPort,
        room,
        close: () => new Promise((done) => {
          room.stopGame();
          for (const ws of wss.clients) ws.terminate();
          wss.close();
          httpServer.close(() => done());
        }),
      });
    });
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const onRemoteClient = (ip) => console.log(`  ✓ Gerät ${ip} hat den Server erreicht.`);
  createServer({ port, onRemoteClient })
    .then(({ port: p, room }) => {
      const loaded = Object.keys(room.models);
      console.log(loaded.length ? `Bot-Modelle geladen: ${loaded.join(', ')}` : 'Keine Bot-Modelle in models/ gefunden (Spiegel und Elite gesperrt).');
      const addrs = lanAddresses();
      console.log('');
      console.log('  ████  TANK ARENA  ████');
      console.log('');
      if (addrs.length) {
        console.log(`  Spieler öffnen: http://${addrs[0].address}:${p}`);
        for (const a of addrs.slice(1)) console.log(`  (alternativ:    http://${a.address}:${p}  – ${a.name})`);
      } else {
        console.log('  Keine Netzwerkverbindung gefunden – nur lokal erreichbar.');
      }
      console.log(`  Auf diesem Mac:  http://localhost:${p}`);
      console.log('');
      console.log('  Sobald ein Mitspieler die Adresse öffnet, erscheint hier "✓ Gerät ... hat den Server erreicht".');
      console.log('  Erscheint nichts, blockiert die Firewall oder das WLAN die Verbindung (siehe README).');
      console.log('');
      console.log('  Beenden: dieses Fenster schließen oder Ctrl + C drücken');
      console.log('');
    })
    .catch((err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Port ${port} ist schon belegt. Läuft der Server bereits? Sonst: PORT=3001 npm start`);
      } else {
        console.error('Serverstart fehlgeschlagen:', err);
      }
      process.exit(1);
    });
}

module.exports = { createServer, lanAddresses };
