/**
 * Tank Arena – Zeichnen: Größe, Hintergrund, Wände, Panzer, Power-ups.
 */
'use strict';

window.TankGame = window.TankGame || {};

(() => {
  const TG = window.TankGame;
  const S = TG.state;
  const { lerp, rand, rgba, shade, roundRect, glowSprite } = TG.util;
  const { PU_INFO } = TG.consts;
  const { addParticle, ring, drawParticles } = TG.fx;

  function resize() {
    if (!S.area) return;
    const rect = S.area.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    S.view.dpr = dpr;
    S.view.w = rect.width;
    S.view.h = rect.height;
    S.canvas.width = Math.round(rect.width * dpr);
    S.canvas.height = Math.round(rect.height * dpr);
    const W = S.meta.arena.w;
    const H = S.meta.arena.h;
    const pad = 14;
    S.view.scale = Math.max(0.1, Math.min((rect.width - pad * 2) / W, (rect.height - pad * 2) / H));
    S.view.ox = (rect.width - W * S.view.scale) / 2;
    S.view.oy = (rect.height - H * S.view.scale) / 2;
    buildBackground();
  }

  /** Boden, Raster, Startfelder und Wände werden einmal in eine Offscreen-Canvas gezeichnet. */
  function buildBackground() {
    const W = S.meta.arena.w;
    const H = S.meta.arena.h;
    const cell = S.meta.arena.cell;
    const s = S.view.scale * S.view.dpr;
    const pad = 40; // Platz für den Leuchtrand
    S.bgLayer = document.createElement('canvas');
    S.bgLayer.width = Math.ceil((W + pad * 2) * s);
    S.bgLayer.height = Math.ceil((H + pad * 2) * s);
    S.bgLayer.pad = pad;
    const g = S.bgLayer.getContext('2d');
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
    for (const sp of S.meta.spawns) {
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

    for (const d of S.decals) drawDecal(d);
  }

  /** Wände aus dem Zellraster: zusammenhängende Formen mit abgerundeten Außenecken. */
  function drawWalls(g) {
    const grid = S.meta.grid;
    const cell = S.meta.arena.cell;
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
    const body = g.createLinearGradient(0, 0, 0, S.meta.arena.h);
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
    if (!S.bgLayer) return;
    const g = S.bgLayer.getContext('2d');
    const grad = g.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r);
    grad.addColorStop(0, 'rgba(0,0,0,0.45)');
    grad.addColorStop(0.6, rgba(d.color, 0.06));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    g.fill();
  }

  function draw(rs, now, dt) {
    const g = S.ctx;
    const { dpr, scale } = S.view;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, S.canvas.width, S.canvas.height);

    // Bildschirmwackeln
    let sx = 0;
    let sy = 0;
    if (S.shake > 0.1) {
      sx = (Math.random() - 0.5) * 2 * S.shake;
      sy = (Math.random() - 0.5) * 2 * S.shake;
      S.shake *= Math.exp(-dt * 9);
    } else S.shake = 0;

    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (S.view.ox + sx * scale), dpr * (S.view.oy + sy * scale));
    if (S.bgLayer) {
      const p = S.bgLayer.pad;
      g.drawImage(S.bgLayer, -p, -p, S.meta.arena.w + p * 2, S.meta.arena.h + p * 2);
    }
    if (!rs) return;
    const time = now / 1000;

    // Rauch & Trümmer (unter den Panzern)
    drawParticles(g, 'under');

    for (const u of rs.powerups) drawPowerup(g, u, time, now);
    for (const m of rs.mines) drawMine(g, m, time);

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
      const hex = S.meta.colors[b.c] ? S.meta.colors[b.c].hex : '#fff';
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
      const hex = S.meta.colors[b.c] ? S.meta.colors[b.c].hex : '#fff';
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
    if (TG.brain) TG.brain.draw(g, rs.tanks, rs.br);
  }

  function drawTank(g, tk, time, dt, now) {
    const info = S.infoById.get(tk.id);
    if (!info) return;
    const col = info.hex;
    const teamHex = S.meta.mode === 'teams' && info.team !== null ? S.meta.teams[info.team].hex : null;
    const R = S.meta.consts.tankRadius;

    let phase = S.trackPhase.get(tk.id) || 0;
    if (tk.moving) phase = (phase + dt * (tk.speed > 0 ? 60 : 40)) % 6;
    S.trackPhase.set(tk.id, phase);

    g.save();
    g.translate(tk.x, tk.y);

    // Spawnschutz: Blinken
    // Tarnung: eigener/Team-Panzer nur halb sichtbar
    let alpha = tk.cloaked ? 0.4 : 1;
    if (tk.prot && Math.sin(time * 22) <= 0) alpha *= 0.35;
    g.globalAlpha = alpha;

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
    if (tk.id === S.myId && now - S.startTime < 4000) {
      const k = ((now - S.startTime) / 1000) % 1;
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
    const since = (now - (S.recoil.get(tk.id) || 0)) / 1000;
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
    // Abprall: gepunkteter Ring
    if (tk.ricochet > 0) {
      g.save();
      g.translate(tk.x, tk.y);
      g.rotate(-time * 2);
      g.strokeStyle = 'rgba(192,132,252,0.85)';
      g.lineWidth = 2;
      g.setLineDash([2, 6]);
      g.beginPath();
      g.arc(0, 0, R + 9, 0, Math.PI * 2);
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
    const info = S.infoById.get(tk.id);
    if (!info) return;
    const teamHex = S.meta.mode === 'teams' && info.team !== null ? S.meta.teams[info.team].hex : null;
    const tagColor = teamHex || info.hex;
    g.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    let tw = S.tagCache.get(tk.id);
    if (tw === undefined) {
      tw = g.measureText(info.name).width;
      S.tagCache.set(tk.id, tw);
    }
    const isBot = info.kind === 'bot';
    const botW = isBot ? 28 : 0;
    const w = tw + 26 + botW;
    const h = 20;
    const x = tk.x - w / 2;
    const y = tk.y - 48;
    g.fillStyle = 'rgba(10,13,20,0.78)';
    g.strokeStyle = rgba(tagColor, tk.id === S.myId ? 1 : 0.7);
    g.lineWidth = tk.id === S.myId ? 1.6 : 1;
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
    if (isBot) {
      g.font = '700 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      g.fillStyle = '#c4b5fd';
      g.textAlign = 'right';
      g.fillText('BOT', x + w - 8, y + h / 2 + 0.5);
      g.textAlign = 'left';
    }
  }

  /** Mine: flag 1 = eigene/Team (kleine Scheibe), 2 = fremde in der Nähe (schwaches Flimmern). */
  function drawMine(g, m, time) {
    const [id, x, y, flag] = m;
    const R = S.meta.consts.mineRadius || 10;
    g.save();
    g.translate(x, y);
    if (flag === 1) {
      g.fillStyle = 'rgba(14,18,28,0.9)';
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, R * 0.7, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = '#fbbf24';
      g.globalAlpha = 0.6 + 0.4 * Math.sin(time * 5 + id);
      g.beginPath();
      g.arc(0, 0, 2.5, 0, Math.PI * 2);
      g.fill();
    } else {
      g.globalAlpha = 0.12 + 0.1 * Math.sin(time * 9 + id * 1.7);
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 1.5;
      g.setLineDash([3, 4]);
      g.beginPath();
      g.arc(0, 0, R * 0.8, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }

  function drawPowerup(g, u, time, now) {
    const [id, x, y, ti] = u;
    const info = PU_INFO[ti];
    if (!S.puSeen.has(id)) {
      S.puSeen.set(id, now);
      ring(x, y, info.color, 40, 10, 0.4, 2);
    }
    const age = (now - S.puSeen.get(id)) / 1000;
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
    } else if (info.key === 'ricochet') {
      g.moveTo(-8, 7); g.lineTo(-3, -6); g.lineTo(3, 6); g.lineTo(8, -7);
      g.strokeStyle = info.color; g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round';
      g.stroke();
      g.beginPath();
    } else if (info.key === 'mine') {
      g.arc(0, 0, 5.5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = info.color; g.lineWidth = 2; g.lineCap = 'round';
      g.beginPath();
      for (const [ax, ay] of [[0, -9], [0, 9], [-9, 0], [9, 0]]) { g.moveTo(0, 0); g.lineTo(ax, ay); }
      g.stroke();
      g.beginPath();
    } else if (info.key === 'cloak') {
      g.moveTo(0, -9); g.quadraticCurveTo(-8, -9, -8, -1); g.lineTo(-8, 9); g.lineTo(-4, 6);
      g.lineTo(0, 9); g.lineTo(4, 6); g.lineTo(8, 9); g.lineTo(8, -1); g.quadraticCurveTo(8, -9, 0, -9);
      g.globalAlpha = 0.5;
    } else {
      g.moveTo(2, -10); g.lineTo(-6, 1); g.lineTo(-0.5, 1); g.lineTo(-2, 10);
      g.lineTo(6, -2); g.lineTo(0.5, -2); g.closePath();
    }
    g.fill();
    g.restore();
  }

  TG.render = { resize, buildBackground, drawDecal, draw, drawTank, drawNameTag, drawPowerup };
})();
