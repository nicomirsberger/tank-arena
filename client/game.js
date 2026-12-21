/**
 * Tank Arena – Spieldarstellung (Canvas 2D): Start/Stopp, Frame-Schleife, öffentliche API.
 *
 * Der Client ist "dumm": Er schickt nur Tasteneingaben an den Server und
 * zeichnet die empfangenen Zustände. Damit die Bewegung trotz 30 Updates/s
 * flüssig ist, wird ca. 70 ms in der Vergangenheit gerendert und zwischen
 * zwei Server-Zuständen interpoliert.
 *
 * Aufbau (Ladereihenfolge in index.html):
 *   effects.js  geteilter Zustand (TankGame.state), Hilfsfunktionen, Partikel
 *   render.js   Hintergrund, Wände, Panzer, Power-ups
 *   hud.js      HUD, Punktestand, Abschussliste
 *   net.js      Server-Zustände, Ereignisse, Interpolation
 *   input.js    Tasteneingabe
 *   game.js     diese Datei: start/stop/Frame-Schleife
 */
'use strict';

(() => {
  const TG = window.TankGame;
  const S = TG.state;
  const $ = (s) => document.querySelector(s);

  function start(msg, id) {
    stop();
    S.meta = msg;
    S.myId = id;
    S.spectator = !msg.players.some((p) => p.id === id); // Zuschauer: kein eigener Panzer
    S.infoById = new Map();
    S.scores = new Map();
    for (const p of msg.players) {
      S.infoById.set(p.id, { ...p, hex: msg.colors[p.colorIndex].hex });
      S.scores.set(p.id, { kills: 0, deaths: 0, connected: true });
    }
    S.snaps = [];
    S.latest = null;
    S.clockOffset = null;
    S.particles = [];
    S.decals = [];
    S.shake = 0;
    S.recoil = new Map();
    S.trackPhase = new Map();
    S.puSeen = new Map();
    S.tagCache = new Map();
    S.teamScores = [0, 0];
    S.lastKiller = null;
    S.sv = null;
    S.keysDown = {};
    S.lastMask = 0;
    S.ended = false;

    S.canvas = $('#game-canvas');
    S.ctx = S.canvas.getContext('2d');
    S.area = $('#game-area');
    S.hudEl = {
      status: $('#hud-status'),
      scores: $('#hud-scores'),
      killfeed: $('#hud-killfeed'),
      powerups: $('#hud-powerups'),
      respawn: $('#hud-respawn'),
      help: $('#hud-help'),
    };
    S.hudEl.killfeed.innerHTML = '';
    S.hudEl.respawn.classList.add('hidden');
    S.hudEl.help.classList.remove('fade');
    if (!S.helpHtml) S.helpHtml = S.hudEl.help.innerHTML;
    S.hudEl.help.innerHTML = S.spectator
      ? 'Zuschauermodus: Die Bots spielen gegeneinander · <kbd>B</kbd> Bot-Gehirn'
      : S.helpHtml;
    TG.hud.buildPowerupHud();
    TG.hud.renderScores();

    S.running = true;
    S.startTime = performance.now();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    // Erst nach dem Einblenden des Spielbildschirms messen
    requestAnimationFrame(() => {
      TG.render.resize();
      S.lastFrame = performance.now();
      S.rafId = requestAnimationFrame(frame);
    });
    setTimeout(() => S.hudEl.help && S.hudEl.help.classList.add('fade'), 7000);
  }

  function stop() {
    S.running = false;
    if (S.rafId) cancelAnimationFrame(S.rafId);
    S.rafId = 0;
    S.keysDown = {};
  }

  function onEnd() {
    S.ended = true;
    S.keysDown = {};
  }

  function frame(now) {
    if (!S.running) return;
    S.rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - S.lastFrame) / 1000);
    S.lastFrame = now;
    if (!S.ended && !S.spectator && now - S.lastInputSent > 1000) TG.input.syncInput(true); // Sicherheits-Wiederholung

    const rs = TG.net.renderState(now);
    TG.fx.updateParticles(dt);
    TG.render.draw(rs, now, dt);
    TG.hud.updateHud(rs);
  }

  window.addEventListener('resize', () => S.running && TG.render.resize());

  // Öffentliche API (wird von lobby.js genutzt)
  TG.start = start;
  TG.stop = stop;
  TG.onState = TG.net.onState;
  TG.onScores = TG.net.onScores;
  TG.onEnd = onEnd;
  Object.defineProperty(TG, 'running', { get: () => S.running, enumerable: true, configurable: true });
})();
