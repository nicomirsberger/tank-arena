/**
 * Tank Arena – Tasteneingabe.
 */
'use strict';

window.TankGame = window.TankGame || {};

(() => {
  const TG = window.TankGame;
  const S = TG.state;

  const KEY = { L: 1, R: 2, U: 4, D: 8, F: 16 };
  const KEYMAP = {
    ArrowLeft: KEY.L, KeyA: KEY.L,
    ArrowRight: KEY.R, KeyD: KEY.R,
    ArrowUp: KEY.U, KeyW: KEY.U,
    ArrowDown: KEY.D, KeyS: KEY.D,
    Space: KEY.F,
  };

  function currentMask() {
    let m = 0;
    for (const code in S.keysDown) if (S.keysDown[code]) m |= KEYMAP[code];
    return m;
  }

  function syncInput(force) {
    if (!S.running || S.ended) return;
    const m = currentMask();
    if (m !== S.lastMask || force) {
      S.lastMask = m;
      S.lastInputSent = performance.now();
      window.Net.send({ t: 'input', k: m });
    }
  }

  /** Alle Tasten loslassen (z. B. bei Fokusverlust), damit der Panzer stehen bleibt. */
  function clearKeys() {
    S.keysDown = {};
    syncInput(true);
  }

  window.addEventListener('keydown', (e) => {
    if (!S.running) return;
    if (e.key === 'Meta') { clearKeys(); return; } // macOS sendet bei gedrückter Cmd-Taste kein keyup
    if (e.code === 'KeyB' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const el = e.target;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (!typing && !e.repeat && TG.brain) TG.brain.toggle();
      return;
    }
    const bit = KEYMAP[e.code];
    if (bit === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!S.keysDown[e.code]) {
      S.keysDown[e.code] = true;
      syncInput();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (!S.running) return;
    if (KEYMAP[e.code] === undefined) return;
    e.preventDefault();
    S.keysDown[e.code] = false;
    syncInput();
  });
  window.addEventListener('blur', () => S.running && clearKeys());
  document.addEventListener('visibilitychange', () => { if (document.hidden && S.running) clearKeys(); });

  TG.input = { KEYMAP, currentMask, syncInput, clearKeys };
})();
