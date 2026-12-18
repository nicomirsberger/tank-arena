/**
 * Tank Arena – Zustand, Hilfsfunktionen und Partikeleffekte (wird als erste Datei geladen).
 */
'use strict';

window.TankGame = window.TankGame || {};

(() => {
  const TG = window.TankGame;

  // ------------------------------------------------------------------ Konstanten

  TG.consts = {
    PU_INFO: [
      { key: 'shield', label: 'Schild', color: '#5ac8fa' },
      { key: 'rapid', label: 'Schnellfeuer', color: '#ff7a45' },
      { key: 'speed', label: 'Tempo', color: '#a3e635' },
      { key: 'ricochet', label: 'Abprall', color: '#c084fc' },
      { key: 'mine', label: 'Minen', color: '#fbbf24' },
      { key: 'cloak', label: 'Tarnung', color: '#94a3b8' },
    ],
    PU_SVG: {
      shield: '<path d="M0-9 7.5-6 7 1.5Q5.5 6.5 0 9.5-5.5 6.5-7 1.5L-7.5-6Z" fill="currentColor"/>',
      rapid: '<rect x="-8" y="-6" width="4" height="12" rx="2" fill="currentColor"/><rect x="-2" y="-6" width="4" height="12" rx="2" fill="currentColor"/><rect x="4" y="-6" width="4" height="12" rx="2" fill="currentColor"/>',
      speed: '<path d="M2-10-6 1h5.5L-2 10 6-2H.5Z" fill="currentColor"/>',
      ricochet: '<path d="M-8 7-3-6 3 6 8-7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
      mine: '<circle r="5.5" fill="currentColor"/><path d="M0-9V9M-9 0H9M-6.5-6.5 6.5 6.5M-6.5 6.5 6.5-6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      cloak: '<path d="M0-9Q-8-9-8-1V9L-4 6 0 9 4 6 8 9V-1Q8-9 0-9Z" fill="currentColor" fill-opacity="0.45" stroke="currentColor" stroke-width="1.6"/><circle cx="-3" cy="-2" r="1.6" fill="currentColor"/><circle cx="3" cy="-2" r="1.6" fill="currentColor"/>',
    },
  };

  // ------------------------------------------------------------------ Gemeinsamer Zustand

  /** Von allen Client-Modulen geteilter, veränderlicher Zustand (start() setzt ihn zurück). */
  const S = TG.state = {
    canvas: null,
    ctx: null,
    area: null,
    running: false,
    ended: false,
    rafId: 0,
    lastFrame: 0,
    meta: null,          // Startnachricht (Karte, Spieler, Modus)
    myId: null,
    infoById: new Map(), // id -> {name, colorIndex, team, hex}
    snaps: [],           // empfangene Zustände
    latest: null,
    clockOffset: null,   // lokale Zeit - Serverzeit (ms)
    view: { scale: 1, ox: 0, oy: 0, dpr: 1, w: 0, h: 0 },
    bgLayer: null,       // vorgerenderter Hintergrund inkl. Wände
    decals: [],          // Brandflecken
    particles: [],
    shake: 0,
    keysDown: {},
    lastMask: 0,
    lastInputSent: 0,
    recoil: new Map(),   // id -> Zeitpunkt des letzten Schusses
    trackPhase: new Map(),
    puSeen: new Map(),   // Power-up-ID -> erstes Auftauchen (Einblend-Animation)
    scores: new Map(),   // id -> {kills, deaths, connected}
    teamScores: [0, 0],
    lastKiller: null,
    startTime: 0,
    glowCache: new Map(),
    tagCache: new Map(),
    hudEl: {},           // DOM-Elemente des HUD
  };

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
    let c = S.glowCache.get(hex);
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
    S.glowCache.set(hex, c);
    return c;
  }

  function colorOf(id) {
    const info = S.infoById.get(id);
    return info ? info.hex : '#ffffff';
  }

  function nameOf(id) {
    const info = S.infoById.get(id);
    return info ? info.name : '?';
  }

  TG.util = { lerp, lerpAngle, rand, hexToRgb, rgba, shade, escapeHtml, roundRect, glowSprite, colorOf, nameOf };

  // ------------------------------------------------------------------ Partikel

  function addParticle(p) {
    if (S.particles.length > 900) S.particles.splice(0, 100);
    S.particles.push(p);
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
    S.decals.push({ x, y, r: rand(26, 34), color });
    if (S.decals.length > 40) S.decals.shift();
    TG.render.drawDecal(S.decals[S.decals.length - 1]);
  }

  function updateParticles(dt) {
    let w = 0;
    for (let i = 0; i < S.particles.length; i++) {
      const p = S.particles[i];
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
      S.particles[w++] = p;
    }
    S.particles.length = w;
  }

  /** mode: 'under' (Rauch, Trümmer), 'add' (Leuchteffekte, additiv), 'text' (schwebende Texte) */
  function drawParticles(g, mode) {
    const additive = mode === 'add';
    for (const p of S.particles) {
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

  TG.fx = {
    addParticle, sparks, smoke, ring, glow, floater, muzzleFlash, explosion, updateParticles, drawParticles,
  };
})();
