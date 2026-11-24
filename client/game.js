/**
 * Tank Arena – Spieldarstellung (Canvas 2D).
 *
 * Der Client ist "dumm": Er schickt nur Tasteneingaben an den Server und
 * zeichnet die empfangenen Zustände. Damit die Bewegung trotz 30 Updates/s
 * flüssig ist, wird ca. 70 ms in der Vergangenheit gerendert und zwischen
 * zwei Server-Zuständen interpoliert.
 */
'use strict';

window.TankGame = (() => {
  // ------------------------------------------------------------------ Konstanten

  const KEY = { L: 1, R: 2, U: 4, D: 8, F: 16 };
  const KEYMAP = {
    ArrowLeft: KEY.L, KeyA: KEY.L,
    ArrowRight: KEY.R, KeyD: KEY.R,
    ArrowUp: KEY.U, KeyW: KEY.U,
    ArrowDown: KEY.D, KeyS: KEY.D,
    Space: KEY.F,
  };
  const INTERP_DELAY = 70; // ms
  const PU_INFO = [
    { key: 'shield', label: 'Schild', color: '#5ac8fa' },
    { key: 'rapid', label: 'Schnellfeuer', color: '#ff7a45' },
    { key: 'speed', label: 'Tempo', color: '#a3e635' },
  ];
  const PU_SVG = {
    shield: '<path d="M0-9 7.5-6 7 1.5Q5.5 6.5 0 9.5-5.5 6.5-7 1.5L-7.5-6Z" fill="currentColor"/>',
    rapid: '<rect x="-8" y="-6" width="4" height="12" rx="2" fill="currentColor"/><rect x="-2" y="-6" width="4" height="12" rx="2" fill="currentColor"/><rect x="4" y="-6" width="4" height="12" rx="2" fill="currentColor"/>',
    speed: '<path d="M2-10-6 1h5.5L-2 10 6-2H.5Z" fill="currentColor"/>',
  };

  // ------------------------------------------------------------------ Zustand

  const $ = (s) => document.querySelector(s);
  let canvas;
  let ctx;
  let area;
  let running = false;
  let ended = false;
  let rafId = 0;
  let lastFrame = 0;
  let meta = null;          // Startnachricht (Karte, Spieler, Modus)
  let myId = null;
  let infoById = new Map(); // id -> {name, colorIndex, team, hex}
  let snaps = [];           // empfangene Zustände
  let latest = null;
  let clockOffset = null;   // lokale Zeit - Serverzeit (ms)
  let view = { scale: 1, ox: 0, oy: 0, dpr: 1, w: 0, h: 0 };
  let bgLayer = null;       // vorgerenderter Hintergrund inkl. Wände
  let decals = [];          // Brandflecken
  let particles = [];
  let shake = 0;
  let keysDown = {};
  let lastMask = 0;
  let lastInputSent = 0;
  let recoil = new Map();   // id -> Zeitpunkt des letzten Schusses
  let trackPhase = new Map();
  let puSeen = new Map();   // Power-up-ID -> erstes Auftauchen (Einblend-Animation)
  let scores = new Map();   // id -> {kills, deaths, connected}
  let teamScores = [0, 0];
  let lastKiller = null;
  let startTime = 0;
  let glowCache = new Map();
  let tagCache = new Map();
  let hud = {};

  // ------------------------------------------------------------------ Hilfsfunktionen

  const lerp = (a, b, t) => a + (b - a) * t;
  function lerpAngle(a, b, t) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }
  const rand = (a, b) => a + Math.random() * (b - a);

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(hex, a) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${a})`;
  }
  /** Farbe aufhellen (amt > 0) oder abdunkeln (amt < 0). */
  function shade(hex, amt) {
    const [r, g, b] = hexToRgb(hex);
    const f = (c) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt));
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** Abgerundetes Rechteck; r als Zahl oder [oben-links, oben-rechts, unten-rechts, unten-links]. */
  function roundRect(g, x, y, w, h, r) {
    const [tl, tr, br, bl] = Array.isArray(r) ? r : [r, r, r, r];
    g.moveTo(x + tl, y);
    g.lineTo(x + w - tr, y);
    if (tr) g.arcTo(x + w, y, x + w, y + tr, tr); else g.lineTo(x + w, y);
    g.lineTo(x + w, y + h - br);
    if (br) g.arcTo(x + w, y + h, x + w - br, y + h, br); else g.lineTo(x + w, y + h);
    g.lineTo(x + bl, y + h);
    if (bl) g.arcTo(x, y + h, x, y + h - bl, bl); else g.lineTo(x, y + h);
    g.lineTo(x, y + tl);
    if (tl) g.arcTo(x, y, x + tl, y, tl); else g.lineTo(x, y);
    g.closePath();
  }

  /** Weicher Leuchtpunkt pro Farbe (einmal vorgerendert, dann nur noch drawImage). */
  function glowSprite(hex) {
    let c = glowCache.get(hex);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, rgba(hex, 0.9));
    grad.addColorStop(0.25, rgba(hex, 0.45));
    grad.addColorStop(1, rgba(hex, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glowCache.set(hex, c);
    return c;
  }

  function colorOf(id) {
    const info = infoById.get(id);
    return info ? info.hex : '#ffffff';
  }

  // ------------------------------------------------------------------ Eingabe

  function currentMask() {
    let m = 0;
    for (const code in keysDown) if (keysDown[code]) m |= KEYMAP[code];
    return m;
  }

  function syncInput(force) {
    if (!running || ended) return;
    const m = currentMask();
    if (m !== lastMask || force) {
      lastMask = m;
      lastInputSent = performance.now();
      window.Net.send({ t: 'input', k: m });
    }
  }

  /** Alle Tasten loslassen (z. B. bei Fokusverlust), damit der Panzer stehen bleibt. */
  function clearKeys() {
    keysDown = {};
    syncInput(true);
  }

  window.addEventListener('keydown', (e) => {
    if (!running) return;
    if (e.key === 'Meta') { clearKeys(); return; } // macOS sendet bei gedrückter Cmd-Taste kein keyup
    const bit = KEYMAP[e.code];
    if (bit === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!keysDown[e.code]) {
      keysDown[e.code] = true;
      syncInput();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (!running) return;
    if (KEYMAP[e.code] === undefined) return;
    e.preventDefault();
    keysDown[e.code] = false;
    syncInput();
  });
  window.addEventListener('blur', () => running && clearKeys());
  document.addEventListener('visibilitychange', () => { if (document.hidden && running) clearKeys(); });
  window.addEventListener('resize', () => running && resize());

  // ------------------------------------------------------------------ Start / Stopp

  function start(msg, id) {
    stop();
    meta = msg;
    myId = id;
    infoById = new Map();
    scores = new Map();
    for (const p of msg.players) {
      infoById.set(p.id, { ...p, hex: msg.colors[p.colorIndex].hex });
      scores.set(p.id, { kills: 0, deaths: 0, connected: true });
    }
    snaps = [];
    latest = null;
    clockOffset = null;
    particles = [];
    decals = [];
    shake = 0;
    recoil = new Map();
    trackPhase = new Map();
    puSeen = new Map();
    tagCache = new Map();
    teamScores = [0, 0];
    lastKiller = null;
    keysDown = {};
    lastMask = 0;
    ended = false;

    canvas = $('#game-canvas');
    ctx = canvas.getContext('2d');
    area = $('#game-area');
    hud = {
      status: $('#hud-status'),
      scores: $('#hud-scores'),
      killfeed: $('#hud-killfeed'),
      powerups: $('#hud-powerups'),
      respawn: $('#hud-respawn'),
      help: $('#hud-help'),
    };
    hud.killfeed.innerHTML = '';
    hud.respawn.classList.add('hidden');
    hud.help.classList.remove('fade');
    buildPowerupHud();
    renderScores();

    running = true;
    startTime = performance.now();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    // Erst nach dem Einblenden des Spielbildschirms messen
    requestAnimationFrame(() => {
      resize();
      lastFrame = performance.now();
      rafId = requestAnimationFrame(frame);
    });
    setTimeout(() => hud.help && hud.help.classList.add('fade'), 7000);
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    keysDown = {};
  }

  function onEnd() {
    ended = true;
    keysDown = {};
  }

  // ------------------------------------------------------------------ Netzwerk-Daten

  function onState(s) {
    if (!running) return;
    const now = performance.now();
    const off = now - s.st;
    // Uhrabgleich: kleinster beobachteter Versatz (= geringste Latenz), langsam nachgeführt
    if (clockOffset === null || off < clockOffset) clockOffset = off;
    else clockOffset += (off - clockOffset) * 0.02;
    s.pm = new Map(s.p.map((e) => [e[0], e]));
    s.bm = new Map(s.b.map((e) => [e[0], e]));
    s.done = false;
    snaps.push(s);
    latest = s;
    if (snaps.length > 90) {
      const old = snaps.shift();
      if (!old.done) processEvents(old);
    }
  }

  function onScores(msg) {
    if (!running) return;
    let changed = new Set();
    for (const [id, kills, deaths, connected] of msg.p) {
      const prev = scores.get(id);
      if (prev && kills > prev.kills) changed.add(id);
      scores.set(id, { kills, deaths, connected: !!connected });
    }
    teamScores = msg.ts || [0, 0];
    renderScores(changed);
  }

  // ------------------------------------------------------------------ Ereignisse -> Effekte

  function processEvents(s) {
    s.done = true;
    for (const ev of s.ev) {
      try { handleEvent(ev); } catch (e) { /* Effektfehler dürfen das Spiel nie stoppen */ }
    }
  }

  function handleEvent(ev) {
    const type = ev[0];
    if (type === 'shot') {
      const [, id, x, y, a] = ev;
      recoil.set(id, performance.now());
      muzzleFlash(x, y, a, colorOf(id));
    } else if (type === 'bounce') {
      const [, x, y, ci] = ev;
      sparks(x, y, meta.colors[ci] ? meta.colors[ci].hex : '#fff', 6, 160);
    } else if (type === 'fizzle') {
      const [, x, y] = ev;
      sparks(x, y, '#9aa4b8', 4, 90);
      smoke(x, y, 2, 0.5);
    } else if (type === 'kill') {
      const [, killerId, victimId, x, y] = ev;
      explosion(x, y, colorOf(victimId));
      const involved = killerId === myId || victimId === myId;
      shake = Math.max(shake, involved ? 14 : 6);
      if (victimId === myId) lastKiller = killerId;
      addKillfeed(killerId, victimId);
    } else if (type === 'shield') {
      const [, , x, y] = ev;
      ring(x, y, '#5ac8fa', 10, 60, 0.45, 4);
      sparks(x, y, '#5ac8fa', 18, 260);
      shake = Math.max(shake, 4);
    } else if (type === 'deflect') {
      const [, , x, y] = ev;
      ring(x, y, '#ffffff', 4, 22, 0.25, 2);
      sparks(x, y, '#dfe8ff', 5, 120);
    } else if (type === 'pick') {
      const [, id, ti, x, y] = ev;
      const info = PU_INFO[ti];
      ring(x, y, info.color, 8, 55, 0.5, 3);
      sparks(x, y, info.color, 14, 200);
      floater(x, y - 30, '+' + info.label, info.color);
      if (id === myId) shake = Math.max(shake, 2);
    } else if (type === 'spawn') {
      const [, id, x, y] = ev;
      ring(x, y, colorOf(id), 60, 22, 0.45, 3);
      glow(x, y, colorOf(id), 90, 0.5);
    } else if (type === 'leave') {
      const [, id, x, y] = ev;
      smoke(x, y, 8, 1.2);
      addFeedHtml(`<b style="color:${colorOf(id)}">${escapeHtml(nameOf(id))}</b> hat das Spiel verlassen`, false);
    }
  }

  function nameOf(id) {
    const info = infoById.get(id);
    return info ? info.name : '?';
  }

  // ------------------------------------------------------------------ Partikel

  function addParticle(p) {
    if (particles.length > 900) particles.splice(0, 100);
    particles.push(p);
  }

  function sparks(x, y, color, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(0.3, 1) * speed;
      addParticle({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.2, 0.45), max: 0.45, color, size: rand(1.2, 2.4), drag: 3.5 });
    }
  }
  function smoke(x, y, n, life) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(10, 50);
      const l = rand(0.6, 1) * life;
      addParticle({ k: 'smoke', x: x + rand(-6, 6), y: y + rand(-6, 6), vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: l, max: l, size: rand(8, 16), grow: rand(18, 34), drag: 1.5 });
    }
  }
  function ring(x, y, color, r0, r1, life, width) {
    addParticle({ k: 'ring', x, y, vx: 0, vy: 0, r0, r1, life, max: life, color, width, drag: 0 });
  }
  function glow(x, y, color, size, life) {
    addParticle({ k: 'glow', x, y, vx: 0, vy: 0, size, life, max: life, color, drag: 0 });
  }
  function floater(x, y, text, color) {
    addParticle({ k: 'text', x, y, vx: 0, vy: -28, life: 1.1, max: 1.1, text, color, drag: 0.5 });
  }
  function muzzleFlash(x, y, a, color) {
    addParticle({ k: 'flash', x, y, a, vx: 0, vy: 0, life: 0.09, max: 0.09, color, drag: 0 });
    glow(x, y, color, 46, 0.12);
    for (let i = 0; i < 4; i++) {
      const aa = a + rand(-0.45, 0.45);
      const v = rand(120, 260);
      addParticle({ k: 'spark', x, y, vx: Math.cos(aa) * v, vy: Math.sin(aa) * v, life: rand(0.1, 0.2), max: 0.2, color: '#ffe7b0', size: 1.6, drag: 6 });
    }
    smoke(x, y, 1, 0.45);
  }
  function explosion(x, y, color) {
    glow(x, y, '#ffffff', 120, 0.18);
    glow(x, y, color, 220, 0.5);
    ring(x, y, color, 12, 95, 0.45, 5);
    ring(x, y, '#ffd9a0', 6, 60, 0.3, 3);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(80, 420);
      const c = i % 3 === 0 ? '#ffd28a' : i % 3 === 1 ? '#ffffff' : color;
      addParticle({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.3, 0.8), max: 0.8, color: c, size: rand(1.5, 3), drag: 2.6 });
    }
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(60, 220);
      addParticle({ k: 'debris', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.6, 1.1), max: 1.1, color: i % 2 ? '#2f3646' : color, size: rand(3, 6), rot: rand(0, 6), vr: rand(-10, 10), drag: 2.2 });
    }
    smoke(x, y, 10, 1.4);
    decals.push({ x, y, r: rand(26, 34), color });
    if (decals.length > 40) decals.shift();
    drawDecal(decals[decals.length - 1]);
  }

  function updateParticles(dt) {
    let w = 0;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      if (p.drag) {
        const d = Math.exp(-p.drag * dt);
        p.vx *= d;
        p.vy *= d;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.vr) p.rot += p.vr * dt;
      particles[w++] = p;
    }
    particles.length = w;
  }

  /** mode: 'under' (Rauch, Trümmer), 'add' (Leuchteffekte, additiv), 'text' (schwebende Texte) */
  function drawParticles(g, mode) {
    const additive = mode === 'add';
    for (const p of particles) {
      const t = p.life / p.max; // 1 -> 0
      if ((p.k === 'text') !== (mode === 'text')) continue;
      if (additive) {
        if (p.k === 'spark') {
          g.strokeStyle = p.color;
          g.globalAlpha = Math.min(1, t * 1.6);
          g.lineWidth = p.size;
          g.beginPath();
          g.moveTo(p.x, p.y);
          g.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
          g.stroke();
        } else if (p.k === 'glow') {
          const s = p.size * (0.6 + 0.4 * t);
          g.globalAlpha = t;
          g.drawImage(glowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
        } else if (p.k === 'ring') {
          const r = lerp(p.r1, p.r0, t);
          g.strokeStyle = p.color;
          g.globalAlpha = t * 0.9;
          g.lineWidth = p.width * t + 0.5;
          g.beginPath();
          g.arc(p.x, p.y, Math.max(0.1, r), 0, Math.PI * 2);
          g.stroke();
        } else if (p.k === 'flash') {
          g.globalAlpha = t;
          g.save();
          g.translate(p.x, p.y);
          g.rotate(p.a);
          g.fillStyle = '#fff3cf';
          g.beginPath();
          g.moveTo(-2, -6);
          g.lineTo(18, 0);
          g.lineTo(-2, 6);
          g.closePath();
          g.fill();
          g.fillStyle = p.color;
          g.beginPath();
          g.moveTo(0, -9);
          g.lineTo(10, 0);
          g.lineTo(0, 9);
          g.closePath();
          g.fill();
          g.restore();
        }
      } else if (p.k === 'smoke') {
        const s = p.size + (1 - t) * p.grow;
        g.globalAlpha = t * 0.28;
        g.fillStyle = '#7c8597';
        g.beginPath();
        g.arc(p.x, p.y, s, 0, Math.PI * 2);
        g.fill();
      } else if (p.k === 'debris') {
        g.globalAlpha = Math.min(1, t * 2);
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.rot);
        g.fillStyle = p.color;
        g.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
        g.restore();
      } else if (p.k === 'text') {
        g.globalAlpha = Math.min(1, t * 2);
        g.font = '700 14px -apple-system, BlinkMacSystemFont, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = p.color;
        g.fillText(p.text, p.x, p.y);
      }
    }
    g.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ Größe & Hintergrund

  function resize() {
    if (!area) return;
    const rect = area.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.dpr = dpr;
    view.w = rect.width;
    view.h = rect.height;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const W = meta.arena.w;
    const H = meta.arena.h;
    const pad = 14;
    view.scale = Math.max(0.1, Math.min((rect.width - pad * 2) / W, (rect.height - pad * 2) / H));
    view.ox = (rect.width - W * view.scale) / 2;
    view.oy = (rect.height - H * view.scale) / 2;
    buildBackground();
  }

  /** Boden, Raster, Startfelder und Wände werden einmal in eine Offscreen-Canvas gezeichnet. */
  function buildBackground() {
    const W = meta.arena.w;
    const H = meta.arena.h;
    const cell = meta.arena.cell;
    const s = view.scale * view.dpr;
    const pad = 40; // Platz für den Leuchtrand
    bgLayer = document.createElement('canvas');
    bgLayer.width = Math.ceil((W + pad * 2) * s);
    bgLayer.height = Math.ceil((H + pad * 2) * s);
    bgLayer.pad = pad;
    const g = bgLayer.getContext('2d');
    g.scale(s, s);
    g.translate(pad, pad);

    // Leuchtrand der Arena
    g.save();
    g.shadowColor = 'rgba(90,140,255,0.35)';
    g.shadowBlur = 30;
    g.fillStyle = '#0f1420';
    g.beginPath();
    roundRect(g, 0, 0, W, H, 18);
    g.fill();
    g.restore();

    // Boden mit Verlauf
    const floor = g.createLinearGradient(0, 0, W, H);
    floor.addColorStop(0, '#141b2b');
    floor.addColorStop(1, '#0d121c');
    g.fillStyle = floor;
    g.beginPath();
    roundRect(g, 0, 0, W, H, 18);
    g.fill();

    g.save();
    g.beginPath();
    roundRect(g, 0, 0, W, H, 18);
    g.clip();
    // Lichtschein in der Mitte
    const center = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.6);
    center.addColorStop(0, 'rgba(80,120,255,0.07)');
    center.addColorStop(1, 'rgba(80,120,255,0)');
    g.fillStyle = center;
    g.fillRect(0, 0, W, H);
    // Raster
    g.lineWidth = 1;
    for (let x = cell; x < W; x += cell) {
      g.strokeStyle = x % (cell * 4) === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.025)';
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    }
    for (let y = cell; y < H; y += cell) {
      g.strokeStyle = y % (cell * 4) === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.025)';
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    }
    // Startfelder
    for (const sp of meta.spawns) {
      g.strokeStyle = 'rgba(255,255,255,0.07)';
      g.setLineDash([6, 6]);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(sp.x, sp.y, 30, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = 'rgba(255,255,255,0.025)';
      g.fill();
    }
    g.restore();

    drawWalls(g);

    // Rahmen
    g.strokeStyle = 'rgba(140,170,255,0.22)';
    g.lineWidth = 2;
    g.beginPath();
    roundRect(g, 1, 1, W - 2, H - 2, 17);
    g.stroke();

    for (const d of decals) drawDecal(d);
  }

  /** Wände aus dem Zellraster: zusammenhängende Formen mit abgerundeten Außenecken. */
  function drawWalls(g) {
    const grid = meta.grid;
    const cell = meta.arena.cell;
    const rows = grid.length;
    const cols = grid[0].length;
    const wall = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && grid[y][x] === '1';
    const R = 9;
    const cells = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (!wall(x, y)) continue;
        const t = !wall(x, y - 1);
        const b = !wall(x, y + 1);
        const l = !wall(x - 1, y);
        const r = !wall(x + 1, y);
        cells.push({ x: x * cell, y: y * cell, t, b, l, r, radii: [t && l ? R : 0, t && r ? R : 0, b && r ? R : 0, b && l ? R : 0] });
      }
    }
    const pathAll = (inset) => {
      g.beginPath();
      for (const c of cells) {
        const il = c.l ? inset : 0;
        const ir = c.r ? inset : 0;
        const it = c.t ? inset : 0;
        const ib = c.b ? inset : 0;
        // kleine Überlappung (0.5) verhindert Haarlinien zwischen Zellen
        const ox = c.l ? 0 : -0.5;
        const ow = (c.r ? 0 : 0.5) - ox;
        const oy = c.t ? 0 : -0.5;
        const oh = (c.b ? 0 : 0.5) - oy;
        roundRect(g, c.x + il + ox, c.y + it + oy, cell - il - ir + ow, cell - it - ib + oh,
          c.radii.map((v) => Math.max(0, v - inset)));
      }
    };
    // Schatten
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.65)';
    g.shadowBlur = 22;
    g.shadowOffsetY = 9;
    g.fillStyle = '#05070b';
    pathAll(0);
    g.fill();
    g.restore();
    // Rand
    g.fillStyle = '#3b4862';
    pathAll(0);
    g.fill();
    // Körper
    const body = g.createLinearGradient(0, 0, 0, meta.arena.h);
    body.addColorStop(0, '#29324a');
    body.addColorStop(1, '#1e2537');
    g.fillStyle = body;
    pathAll(1.6);
    g.fill();
    // Glanzkante oben, Akzentlinie unten
    g.lineWidth = 1.5;
    for (const c of cells) {
      if (c.t) {
        g.strokeStyle = 'rgba(255,255,255,0.13)';
        g.beginPath();
        g.moveTo(c.x + (c.l ? R : 0), c.y + 3);
        g.lineTo(c.x + cell - (c.r ? R : 0), c.y + 3);
        g.stroke();
      }
      if (c.b) {
        g.strokeStyle = 'rgba(120,150,255,0.22)';
        g.beginPath();
        g.moveTo(c.x + (c.l ? R : 0), c.y + cell - 1);
        g.lineTo(c.x + cell - (c.r ? R : 0), c.y + cell - 1);
        g.stroke();
      }
    }
  }

  /** Brandfleck auf dem Boden (unter den Wänden nicht sichtbar, da Zellen frei). */
  function drawDecal(d) {
    if (!bgLayer) return;
    const g = bgLayer.getContext('2d');
    const grad = g.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r);
    grad.addColorStop(0, 'rgba(0,0,0,0.45)');
    grad.addColorStop(0.6, rgba(d.color, 0.06));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    g.fill();
  }

  // ------------------------------------------------------------------ Interpolation

  function renderState(now) {
    if (!snaps.length || clockOffset === null) return null;
    const rt = now - clockOffset - INTERP_DELAY;
    for (const s of snaps) {
      if (s.st > rt) break;
      if (!s.done) processEvents(s);
    }
    // Alte Zustände verwerfen (mindestens einen vor rt behalten)
    while (snaps.length > 2 && snaps[1].st <= rt) {
      const old = snaps.shift();
      if (!old.done) processEvents(old);
    }
    let a = snaps[0];
    let b = snaps[0];
    if (rt > snaps[0].st) {
      b = snaps[snaps.length - 1];
      a = b;
      for (let i = 0; i < snaps.length - 1; i++) {
        if (snaps[i].st <= rt && rt <= snaps[i + 1].st) { a = snaps[i]; b = snaps[i + 1]; break; }
      }
    }
    const t = b.st === a.st ? 1 : Math.min(1, Math.max(0, (rt - a.st) / (b.st - a.st)));

    const tanks = [];
    for (const e of b.p) {
      const pa = a.pm.get(e[0]);
      let x = e[1];
      let y = e[2];
      let ang = e[3];
      if (pa && (pa[4] & 1) === (e[4] & 1) && Math.hypot(pa[1] - e[1], pa[2] - e[2]) < 120) {
        x = lerp(pa[1], e[1], t);
        y = lerp(pa[2], e[2], t);
        ang = lerpAngle(pa[3], e[3], t);
      }
      const src = pa && t < 0.5 ? pa : e;
      tanks.push({
        id: e[0], x, y, a: ang,
        alive: !!(src[4] & 1), prot: !!(e[4] & 2), moving: !!(e[4] & 4),
        respawn: pa ? lerp(pa[5], e[5], t) : e[5],
        shield: e[6], rapid: e[7], speed: e[8],
      });
    }
    const bullets = [];
    const dtS = Math.max(1, b.st - a.st) / 1000;
    for (const e of a.b) {
      const nb = b.bm.get(e[0]);
      if (nb) {
        bullets.push({ x: lerp(e[1], nb[1], t), y: lerp(e[2], nb[2], t), vx: (nb[1] - e[1]) / dtS, vy: (nb[2] - e[2]) / dtS, c: e[3] });
      } else if (a === b) {
        bullets.push({ x: e[1], y: e[2], vx: 0, vy: 0, c: e[3] });
      }
    }
    return { tanks, bullets, powerups: b.u, tl: b.tl };
  }

  // ------------------------------------------------------------------ Zeichnen

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (!ended && now - lastInputSent > 1000) syncInput(true); // Sicherheits-Wiederholung

    const rs = renderState(now);
    updateParticles(dt);
    draw(rs, now, dt);
    updateHud(rs);
  }

  function draw(rs, now, dt) {
    const g = ctx;
    const { dpr, scale } = view;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);

    // Bildschirmwackeln
    let sx = 0;
    let sy = 0;
    if (shake > 0.1) {
      sx = (Math.random() - 0.5) * 2 * shake;
      sy = (Math.random() - 0.5) * 2 * shake;
      shake *= Math.exp(-dt * 9);
    } else shake = 0;

    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (view.ox + sx * scale), dpr * (view.oy + sy * scale));
    if (bgLayer) {
      const p = bgLayer.pad;
      g.drawImage(bgLayer, -p, -p, meta.arena.w + p * 2, meta.arena.h + p * 2);
    }
    if (!rs) return;
    const time = now / 1000;

    // Rauch & Trümmer (unter den Panzern)
    drawParticles(g, 'under');

    for (const u of rs.powerups) drawPowerup(g, u, time, now);

    // Tempo-Spur
    for (const tk of rs.tanks) {
      if (tk.alive && tk.speed > 0 && tk.moving && Math.random() < 0.7) {
        const back = tk.a + Math.PI;
        addParticle({ k: 'glow', x: tk.x + Math.cos(back) * 20 + rand(-6, 6), y: tk.y + Math.sin(back) * 20 + rand(-6, 6), vx: 0, vy: 0, size: 26, life: 0.35, max: 0.35, color: '#a3e635', drag: 0 });
      }
    }

    for (const tk of rs.tanks) if (tk.alive) drawTank(g, tk, time, dt, now);

    // Kugeln
    g.globalCompositeOperation = 'lighter';
    for (const b of rs.bullets) {
      const hex = meta.colors[b.c] ? meta.colors[b.c].hex : '#fff';
      g.drawImage(glowSprite(hex), b.x - 18, b.y - 18, 36, 36);
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 1) {
        g.strokeStyle = rgba(hex, 0.55);
        g.lineWidth = 3;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(b.x, b.y);
        g.lineTo(b.x - (b.vx / sp) * 16, b.y - (b.vy / sp) * 16);
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
    for (const b of rs.bullets) {
      const hex = meta.colors[b.c] ? meta.colors[b.c].hex : '#fff';
      g.fillStyle = '#ffffff';
      g.strokeStyle = hex;
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(b.x, b.y, 4, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }

    // Leuchteffekte
    g.globalCompositeOperation = 'lighter';
    drawParticles(g, 'add');
    g.globalCompositeOperation = 'source-over';
    // Schwebende Texte obenauf
    drawParticles(g, 'text');

    for (const tk of rs.tanks) if (tk.alive) drawNameTag(g, tk, now);
  }

  function drawTank(g, tk, time, dt, now) {
    const info = infoById.get(tk.id);
    if (!info) return;
    const col = info.hex;
    const teamHex = meta.mode === 'teams' && info.team !== null ? meta.teams[info.team].hex : null;
    const R = meta.consts.tankRadius;

    let phase = trackPhase.get(tk.id) || 0;
    if (tk.moving) phase = (phase + dt * (tk.speed > 0 ? 60 : 40)) % 6;
    trackPhase.set(tk.id, phase);

    g.save();
    g.translate(tk.x, tk.y);

    // Spawnschutz: Blinken
    if (tk.prot) g.globalAlpha = Math.sin(time * 22) > 0 ? 1 : 0.35;

    // Teamring unter dem Panzer
    if (teamHex) {
      g.fillStyle = rgba(teamHex, 0.12);
      g.strokeStyle = rgba(teamHex, 0.9);
      g.lineWidth = 3;
      g.save();
      g.shadowColor = teamHex;
      g.shadowBlur = 12;
      g.beginPath();
      g.arc(0, 0, R + 10, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.restore();
    }

    // Eigener Panzer: kurzer Hinweis-Puls am Anfang
    if (tk.id === myId && now - startTime < 4000) {
      const k = ((now - startTime) / 1000) % 1;
      g.strokeStyle = rgba(col, 1 - k);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, R + 8 + k * 26, 0, Math.PI * 2);
      g.stroke();
    }

    // Bodenschatten
    g.fillStyle = 'rgba(0,0,0,0.38)';
    g.beginPath();
    g.ellipse(3, 7, R + 6, R + 2, 0, 0, Math.PI * 2);
    g.fill();

    g.rotate(tk.a);

    // Ketten
    for (const side of [-1, 1]) {
      const y0 = side < 0 ? -20 : 11;
      g.fillStyle = '#151922';
      g.beginPath();
      roundRect(g, -23, y0, 46, 9, 4);
      g.fill();
      g.save();
      g.clip();
      g.strokeStyle = 'rgba(255,255,255,0.09)';
      g.lineWidth = 2;
      for (let x = -24 - phase; x < 24; x += 6) {
        g.beginPath();
        g.moveTo(x, y0);
        g.lineTo(x, y0 + 9);
        g.stroke();
      }
      g.restore();
    }

    // Körper
    const bodyGrad = g.createLinearGradient(0, -13, 0, 13);
    bodyGrad.addColorStop(0, '#465066');
    bodyGrad.addColorStop(1, '#2a303f');
    g.fillStyle = bodyGrad;
    g.beginPath();
    roundRect(g, -18, -13, 36, 26, 7);
    g.fill();
    // Leuchtkante
    g.save();
    g.shadowColor = col;
    g.shadowBlur = 12;
    g.strokeStyle = col;
    g.lineWidth = 1.6;
    g.stroke();
    g.restore();
    // Streifen
    g.fillStyle = col;
    g.beginPath();
    roundRect(g, -15, -9, 4, 18, 2);
    g.fill();
    g.fillStyle = rgba(col, 0.55);
    g.fillRect(-9, -11.5, 18, 2);
    g.fillRect(-9, 9.5, 18, 2);

    // Rohr mit Rückstoß
    const since = (now - (recoil.get(tk.id) || 0)) / 1000;
    const rc = since < 0.15 ? (1 - since / 0.15) * 5 : 0;
    g.fillStyle = '#4b5469';
    g.beginPath();
    roundRect(g, 3 - rc, -3.5, 25, 7, 3);
    g.fill();
    g.fillStyle = col;
    g.beginPath();
    roundRect(g, 25 - rc, -4.5, 7, 9, 2.5);
    g.fill();
    if (tk.rapid > 0) {
      g.globalCompositeOperation = 'lighter';
      const s = 26 + Math.sin(time * 18) * 4;
      g.drawImage(glowSprite('#ff7a45'), 30 - rc - s / 2, -s / 2, s, s);
      g.globalCompositeOperation = 'source-over';
    }

    // Turm
    const tg = g.createRadialGradient(-3, -3, 1, 0, 0, 11);
    tg.addColorStop(0, shade(col, 0.35));
    tg.addColorStop(1, shade(col, -0.25));
    g.fillStyle = tg;
    g.beginPath();
    g.arc(0, 0, 10.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(15,18,26,0.55)';
    g.beginPath();
    g.arc(0, 0, 4.5, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(0, 0, 8.5, -2.4, -1.1);
    g.stroke();

    g.restore();

    // Schildblase
    if (tk.shield > 0) {
      const fade = tk.shield < 2 ? (Math.sin(time * 16) > 0 ? 1 : 0.4) : 1;
      g.save();
      g.translate(tk.x, tk.y);
      g.globalAlpha = fade;
      const sg = g.createRadialGradient(0, 0, R * 0.6, 0, 0, R + 13);
      sg.addColorStop(0, 'rgba(90,200,250,0)');
      sg.addColorStop(1, 'rgba(90,200,250,0.25)');
      g.fillStyle = sg;
      g.beginPath();
      g.arc(0, 0, R + 13, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(140,220,255,0.85)';
      g.lineWidth = 2;
      g.setLineDash([10, 7]);
      g.lineDashOffset = -time * 30;
      g.stroke();
      g.setLineDash([]);
      g.restore();
    }
    // Schnellfeuer: rotierender Bogen
    if (tk.rapid > 0) {
      g.save();
      g.translate(tk.x, tk.y);
      g.rotate(time * 6);
      g.strokeStyle = 'rgba(255,122,69,0.8)';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(0, 0, R + 6, 0, 1.1);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, R + 6, Math.PI, Math.PI + 1.1);
      g.stroke();
      g.restore();
    }
  }

  function drawNameTag(g, tk, now) {
    const info = infoById.get(tk.id);
    if (!info) return;
    const teamHex = meta.mode === 'teams' && info.team !== null ? meta.teams[info.team].hex : null;
    const tagColor = teamHex || info.hex;
    g.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    let tw = tagCache.get(tk.id);
    if (tw === undefined) {
      tw = g.measureText(info.name).width;
      tagCache.set(tk.id, tw);
    }
    const w = tw + 26;
    const h = 20;
    const x = tk.x - w / 2;
    const y = tk.y - 48;
    g.fillStyle = 'rgba(10,13,20,0.78)';
    g.strokeStyle = rgba(tagColor, tk.id === myId ? 1 : 0.7);
    g.lineWidth = tk.id === myId ? 1.6 : 1;
    g.beginPath();
    roundRect(g, x, y, w, h, 10);
    g.fill();
    g.stroke();
    // Farbpunkt des Spielers
    g.fillStyle = info.hex;
    g.beginPath();
    g.arc(x + 11, y + h / 2, 4, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = teamHex ? shade(teamHex, 0.25) : shade(info.hex, 0.3);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(info.name, x + 19, y + h / 2 + 0.5);
  }

  function drawPowerup(g, u, time, now) {
    const [id, x, y, ti] = u;
    const info = PU_INFO[ti];
    if (!puSeen.has(id)) {
      puSeen.set(id, now);
      ring(x, y, info.color, 40, 10, 0.4, 2);
    }
    const age = (now - puSeen.get(id)) / 1000;
    const sc = age < 0.4 ? 1 - Math.pow(1 - age / 0.4, 3) : 1;
    const bob = Math.sin(time * 3 + id) * 3;
    g.save();
    g.translate(x, y + bob);
    g.scale(sc, sc);
    g.globalCompositeOperation = 'lighter';
    const gs = 70 + Math.sin(time * 4 + id) * 8;
    g.globalAlpha = 0.6;
    g.drawImage(glowSprite(info.color), -gs / 2, -gs / 2, gs, gs);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    // Rotierender Ring
    g.save();
    g.rotate(time * 1.6);
    g.strokeStyle = rgba(info.color, 0.75);
    g.lineWidth = 2;
    g.setLineDash([7, 6]);
    g.beginPath();
    g.arc(0, 0, 21, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    g.restore();
    // Kachel
    g.fillStyle = 'rgba(14,18,28,0.92)';
    g.strokeStyle = info.color;
    g.lineWidth = 2;
    g.beginPath();
    roundRect(g, -14, -14, 28, 28, 8);
    g.fill();
    g.stroke();
    // Symbol
    g.fillStyle = info.color;
    g.beginPath();
    if (info.key === 'shield') {
      g.moveTo(0, -9); g.lineTo(7.5, -6); g.lineTo(7, 1.5);
      g.quadraticCurveTo(5.5, 6.5, 0, 9.5); g.quadraticCurveTo(-5.5, 6.5, -7, 1.5);
      g.lineTo(-7.5, -6); g.closePath();
    } else if (info.key === 'rapid') {
      for (const bx of [-8, -2, 4]) roundRect(g, bx, -6, 4, 12, 2);
    } else {
      g.moveTo(2, -10); g.lineTo(-6, 1); g.lineTo(-0.5, 1); g.lineTo(-2, 10);
      g.lineTo(6, -2); g.lineTo(0.5, -2); g.closePath();
    }
    g.fill();
    g.restore();
  }

  // ------------------------------------------------------------------ HUD

  function buildPowerupHud() {
    hud.powerups.innerHTML = '';
    hud.pu = PU_INFO.map((info) => {
      const el = document.createElement('div');
      el.className = 'pu-item hidden';
      el.style.setProperty('--pc', info.color);
      el.innerHTML = `<div class="pu-icon"><svg viewBox="-12 -12 24 24" width="18" height="18">${PU_SVG[info.key]}</svg></div>
        <div class="pu-body"><div class="pu-top"><span>${info.label}</span><span class="sec"></span></div><div class="pu-bar"><i></i></div></div>`;
      hud.powerups.appendChild(el);
      return { el, sec: el.querySelector('.sec'), bar: el.querySelector('.pu-bar i'), last: -1 };
    });
  }

  let lastStatus = '';
  function updateHud(rs) {
    // Zeit / Ziel
    let status;
    let urgent = false;
    if (meta.winType === 'time') {
      const tl = rs && rs.tl !== null && rs.tl !== undefined ? rs.tl : meta.target * 60;
      const sec = Math.ceil(tl);
      status = `<span class="lbl">Zeit</span> ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      urgent = sec <= 30;
    } else {
      status = `<span class="lbl">Ziel</span> ${meta.target} Abschüsse`;
    }
    if (status !== lastStatus) {
      hud.status.innerHTML = status;
      hud.status.classList.toggle('urgent', urgent);
      lastStatus = status;
    }
    if (!rs) return;

    const me = rs.tanks.find((t) => t.id === myId);
    // Power-up-Anzeige
    const vals = me && me.alive ? [me.shield, me.rapid, me.speed] : [0, 0, 0];
    const dur = meta.consts.powerupDuration;
    hud.pu.forEach((p, i) => {
      const v = vals[i];
      const key = Math.round(v * 10);
      if (key === p.last) return;
      p.last = key;
      p.el.classList.toggle('hidden', v <= 0);
      if (v > 0) {
        p.sec.textContent = v.toFixed(1) + ' s';
        p.bar.style.width = Math.min(100, (v / dur) * 100) + '%';
      }
    });

    // Respawn-Hinweis
    if (me && !me.alive && !ended) {
      const killer = lastKiller && lastKiller !== myId ? nameOf(lastKiller) : null;
      hud.respawn.innerHTML = `<div class="big">${killer ? 'Abgeschossen von ' + escapeHtml(killer) : 'Abgeschossen'}</div>
        <div class="small">Respawn in ${Math.max(0, me.respawn).toFixed(1)} s</div>`;
      hud.respawn.classList.remove('hidden');
    } else {
      hud.respawn.classList.add('hidden');
    }
  }

  function renderScores(changed) {
    if (!hud.scores) return;
    const list = [...infoById.values()].map((p) => ({ ...p, ...(scores.get(p.id) || { kills: 0, deaths: 0, connected: true }) }));
    list.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
    const chip = (p) => {
      const teamHex = meta.mode === 'teams' && p.team !== null ? meta.teams[p.team].hex : null;
      const cls = ['score-chip', p.id === myId ? 'me' : '', p.connected ? '' : 'off', teamHex ? 'teamed' : '', changed && changed.has(p.id) ? 'bump' : ''].join(' ');
      return `<div class="${cls}" style="${teamHex ? '--tc:' + teamHex : ''}" title="${escapeHtml(p.name)}">
        <span class="dot" style="--c:${p.hex}"></span><span class="nm">${escapeHtml(p.name)}</span><span class="pts">${p.kills}</span></div>`;
    };
    let html = '';
    if (meta.mode === 'teams') {
      for (const team of [0, 1]) {
        const tm = meta.teams[team];
        html += `<div class="team-score" style="--tc:${tm.hex}">${escapeHtml(tm.name)} ${teamScores[team]}</div>`;
        html += list.filter((p) => p.team === team).map(chip).join('');
      }
    } else {
      html = list.map(chip).join('');
    }
    hud.scores.innerHTML = html;
  }

  function addKillfeed(killerId, victimId) {
    const v = `<b style="color:${colorOf(victimId)}">${escapeHtml(nameOf(victimId))}</b>`;
    let html;
    if (!killerId || killerId === victimId) html = `${v} hat sich selbst abgeschossen`;
    else html = `<b style="color:${colorOf(killerId)}">${escapeHtml(nameOf(killerId))}</b> hat ${v} abgeschossen`;
    addFeedHtml(html, killerId === myId || victimId === myId);
  }

  function addFeedHtml(html, mine) {
    const el = document.createElement('div');
    el.className = 'kf-item' + (mine ? ' me' : '');
    el.innerHTML = html;
    hud.killfeed.appendChild(el);
    while (hud.killfeed.children.length > 5) hud.killfeed.firstChild.remove();
    setTimeout(() => el.classList.add('out'), 5000);
    setTimeout(() => el.remove(), 5600);
  }

  return {
    start,
    stop,
    onState,
    onScores,
    onEnd,
    get running() { return running; },
  };
})();
