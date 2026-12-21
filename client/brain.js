/**
 * Tank Arena – Bot-Gehirn-Overlay (Taste B).
 * Zeigt über jedem Bot: gedrückte Tasten, Sicherheit des Modells, Strategie-Bezeichnung
 * und (nur bei Modell-Bots) die Top-3-Einflussgruppen der Entscheidung als Balken.
 */
'use strict';

window.TankGame = window.TankGame || {};

(() => {
  const TG = window.TankGame;
  const S = TG.state;

  /** Aktionsindex -> Tasten. index = turn*6 + move*2 + fire; turn 0 keine/1 links/2 rechts, move 0 keine/1 vor/2 zurück. */
  function decodeAction(a) {
    const turn = Math.floor(a / 6);
    const move = Math.floor((a % 6) / 2);
    return { left: turn === 1, right: turn === 2, up: move === 1, down: move === 2, fire: a % 2 === 1 };
  }

  function setEnabled(on) {
    S.brainOn = !!on;
    if (window.Net && S.running) window.Net.send({ t: 'brain', on: S.brainOn });
  }

  function toggle() { setEnabled(!S.brainOn); }

  const KEYS = [['←', 'left', -30], ['↓', 'down', -15], ['↑', 'up', 0], ['→', 'right', 15], ['●', 'fire', 30]];

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  /** Zeichnet das Overlay; br = [[botId, action, conf, label, explain]]
   * (conf -1 = keine Wahrscheinlichkeit; explain = [[Gruppe, Anteil]] oder leer). */
  function draw(g, tanks, br) {
    if (!S.brainOn || !br || !br.length) return;
    const R = S.meta.consts.tankRadius;
    const byId = new Map(tanks.map((t) => [t.id, t]));
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [id, action, conf, label, explain] of br) {
      const tk = byId.get(id);
      if (!tk || !tk.alive) continue;
      const keys = decodeAction(action);
      const cx = tk.x;
      const bars = Array.isArray(explain) ? explain.slice(0, 3) : [];
      const extra = bars.length ? bars.length * 13 + 2 : 0;
      let y = tk.y - R - 58 - extra;
      // Hintergrund
      g.fillStyle = 'rgba(8,12,20,0.72)';
      roundRect(g, cx - 46, y - 12, 92, (conf >= 0 ? 52 : 44) + extra, 8);
      g.fill();
      // Label
      g.font = '600 11px system-ui, sans-serif';
      g.fillStyle = '#e2e8f0';
      g.fillText(label, cx, y);
      // Tasten
      y += 17;
      g.font = '700 11px system-ui, sans-serif';
      for (const [sym, name, dx] of KEYS) {
        const on = keys[name];
        g.fillStyle = on ? '#a3e635' : 'rgba(148,163,184,0.25)';
        roundRect(g, cx + dx * 1.4 - 8, y - 8, 16, 16, 4);
        g.fill();
        g.fillStyle = on ? '#0b1220' : 'rgba(226,232,240,0.55)';
        g.fillText(sym, cx + dx * 1.4, y + 0.5);
      }
      // Sicherheit
      if (conf >= 0) {
        y += 16;
        g.fillStyle = 'rgba(148,163,184,0.25)';
        g.fillRect(cx - 36, y - 3, 72, 6);
        g.fillStyle = conf > 0.66 ? '#a3e635' : conf > 0.33 ? '#facc15' : '#f87171';
        g.fillRect(cx - 36, y - 3, 72 * Math.min(1, conf), 6);
      }
      // Top-3-Einflussgruppen: Balkenbreite ~ Anteil, Text = Gruppe
      if (bars.length) {
        y += 6;
        g.font = '10px system-ui, sans-serif';
        for (const [name, share] of bars) {
          y += 13;
          g.fillStyle = 'rgba(56,189,248,0.55)';
          g.fillRect(cx - 42, y - 6, 84 * Math.max(0, Math.min(1, share)), 11);
          g.fillStyle = '#e2e8f0';
          g.fillText(name, cx, y);
        }
      }
    }
    g.restore();
  }

  TG.brain = { draw, toggle, setEnabled, decodeAction };
})();
