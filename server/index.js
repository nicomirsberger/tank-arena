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

/** Alle IPv4-Adressen im lokalen Netz (für die Startausgabe). */
function lanAddresses() {
  const result = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const info of list || []) {
      const v4 = info.family === 'IPv4' || info.family === 4;
      if (v4 && !info.internal) result.push({ name, address: info.address });
    }
  }
  // WLAN-Schnittstelle des Macs (en0) nach vorne
  result.sort((a, b) => (a.name === 'en0' ? -1 : b.name === 'en0' ? 1 : 0));
  return result;
}

/**
 * Erzeugt und startet den Server.
 * @returns {Promise<{port:number, room:Room, close:Function}>}
 */
function createServer({ port = 3000, host = '0.0.0.0' } = {}) {
  const room = new Room();
  const httpServer = http.createServer(serveStatic);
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
      room.joinUrl = addrs.length ? `http://${addrs[0].address}:${actualPort}` : null;
      resolve({
        port: actualPort,
        room,
        close: () => new Promise((done) => {
          if (room.game) room.game.stop();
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
  createServer({ port })
    .then(({ port: p }) => {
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
