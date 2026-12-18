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

const CLIENT_DIR = path.join(__dirname, '..', 'client');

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
 * @returns {Promise<{port:number, room:Room, close:Function}>}
 */
function createServer({ port = 3000, host = '0.0.0.0', onRemoteClient = null, recordDir, modelsDir } = {}) {
  const room = new Room({
    ...(recordDir === undefined ? {} : { recordDir }),
    ...(modelsDir === undefined ? {} : { modelsDir }),
  });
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
    if (pathname === '/progress') req.url = '/progress.html';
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
