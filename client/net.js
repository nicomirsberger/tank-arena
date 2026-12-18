/**
 * Tank Arena – Netzwerk-Daten: Zustände, Ereignisse und Interpolation.
 */
'use strict';

window.TankGame = window.TankGame || {};

(() => {
  const TG = window.TankGame;
  const S = TG.state;
  const { lerp, lerpAngle, colorOf, nameOf, escapeHtml } = TG.util;
  const { PU_INFO } = TG.consts;
  const { sparks, smoke, ring, glow, floater, muzzleFlash, explosion } = TG.fx;
  const { addKillfeed, addFeedHtml, renderScores } = TG.hud;

  const INTERP_DELAY = 70; // ms

  function onState(s) {
    if (!S.running) return;
    const now = performance.now();
    const off = now - s.st;
    // Uhrabgleich: kleinster beobachteter Versatz (= geringste Latenz), langsam nachgeführt
    if (S.clockOffset === null || off < S.clockOffset) S.clockOffset = off;
    else S.clockOffset += (off - S.clockOffset) * 0.02;
    s.pm = new Map(s.p.map((e) => [e[0], e]));
    s.bm = new Map(s.b.map((e) => [e[0], e]));
    s.done = false;
    S.sv = s.sv || null;
    // Neue Wellen-Bots müssen sofort bekannt sein (Farbe/Name), nicht erst bei der verzögerten Ereignisverarbeitung
    for (const ev of s.ev) if (ev[0] === 'join') addPlayer(ev);
    S.snaps.push(s);
    S.latest = s;
    if (S.snaps.length > 90) {
      const old = S.snaps.shift();
      if (!old.done) processEvents(old);
    }
  }

  function addPlayer([, id, name, colorIndex, team, kind]) {
    if (S.infoById.has(id)) return;
    S.infoById.set(id, { id, name, colorIndex, team, kind, hex: S.meta.colors[colorIndex].hex });
    S.scores.set(id, { kills: 0, deaths: 0, connected: true });
    renderScores();
  }

  function onScores(msg) {
    if (!S.running) return;
    let changed = new Set();
    for (const [id, kills, deaths, connected] of msg.p) {
      const prev = S.scores.get(id);
      if (prev && kills > prev.kills) changed.add(id);
      S.scores.set(id, { kills, deaths, connected: !!connected });
    }
    S.teamScores = msg.ts || [0, 0];
    renderScores(changed);
  }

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
      S.recoil.set(id, performance.now());
      muzzleFlash(x, y, a, colorOf(id));
    } else if (type === 'bounce') {
      const [, x, y, ci] = ev;
      sparks(x, y, S.meta.colors[ci] ? S.meta.colors[ci].hex : '#fff', 6, 160);
    } else if (type === 'fizzle') {
      const [, x, y] = ev;
      sparks(x, y, '#9aa4b8', 4, 90);
      smoke(x, y, 2, 0.5);
    } else if (type === 'kill') {
      const [, killerId, victimId, x, y] = ev;
      explosion(x, y, colorOf(victimId));
      const involved = killerId === S.myId || victimId === S.myId;
      S.shake = Math.max(S.shake, involved ? 14 : 6);
      if (victimId === S.myId) S.lastKiller = killerId;
      addKillfeed(killerId, victimId);
    } else if (type === 'shield') {
      const [, , x, y] = ev;
      ring(x, y, '#5ac8fa', 10, 60, 0.45, 4);
      sparks(x, y, '#5ac8fa', 18, 260);
      S.shake = Math.max(S.shake, 4);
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
      if (id === S.myId) S.shake = Math.max(S.shake, 2);
    } else if (type === 'mine') {
      const [, , x, y] = ev;
      explosion(x, y, '#fbbf24');
      ring(x, y, '#fbbf24', 10, 70, 0.4, 3);
      S.shake = Math.max(S.shake, 8);
    } else if (type === 'spawn') {
      const [, id, x, y] = ev;
      ring(x, y, colorOf(id), 60, 22, 0.45, 3);
      glow(x, y, colorOf(id), 90, 0.5);
    } else if (type === 'wave') {
      const [, n, secs] = ev;
      addFeedHtml(`Welle geschafft! Welle ${n} beginnt in ${secs} s`, false);
    } else if (type === 'leave') {
      const [, id, x, y] = ev;
      smoke(x, y, 8, 1.2);
      addFeedHtml(`<b style="color:${colorOf(id)}">${escapeHtml(nameOf(id))}</b> hat das Spiel verlassen`, false);
    }
  }

  function renderState(now) {
    if (!S.snaps.length || S.clockOffset === null) return null;
    const rt = now - S.clockOffset - INTERP_DELAY;
    for (const s of S.snaps) {
      if (s.st > rt) break;
      if (!s.done) processEvents(s);
    }
    // Alte Zustände verwerfen (mindestens einen vor rt behalten)
    while (S.snaps.length > 2 && S.snaps[1].st <= rt) {
      const old = S.snaps.shift();
      if (!old.done) processEvents(old);
    }
    let a = S.snaps[0];
    let b = S.snaps[0];
    if (rt > S.snaps[0].st) {
      b = S.snaps[S.snaps.length - 1];
      a = b;
      for (let i = 0; i < S.snaps.length - 1; i++) {
        if (S.snaps[i].st <= rt && rt <= S.snaps[i + 1].st) { a = S.snaps[i]; b = S.snaps[i + 1]; break; }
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
        ricochet: e[9] || 0, cloak: e[10] || 0, mines: e[11] || 0, cloaked: !!(e[4] & 8),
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
    return { tanks, bullets, powerups: b.u, mines: b.m || [], tl: b.tl, br: b.br || null };
  }

  TG.net = { INTERP_DELAY, onState, onScores, processEvents, handleEvent, renderState };
})();
