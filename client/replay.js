/**
 * Tank Arena – Replay-Player für aufgezeichnete Partien (JSONL aus server/recording/Recorder.js).
 *
 * Liest die Liste über GET /api/recordings, lädt eine Datei über GET /api/recordings/<quelle>/<datei>
 * und zeichnet die `snap`-Zeilen mit den Funktionen aus render.js (Hintergrund, Wände, Panzer,
 * Kugeln, Power-ups, Minen). Zwischen zwei Snapshots (alle 0,1 s) wird interpoliert.
 * Ereignisse (Abschuss, Schuss, Power-up, Spawn) erzeugen beim normalen Abspielen die
 * gleichen Effekte wie im Spiel; beim Springen auf der Zeitleiste werden sie übersprungen.
 */
'use strict';

(() => {
  const TG = window.TankGame;
  const S = TG.state;
  const { lerp, lerpAngle, escapeHtml } = TG.util;
  const $ = (s) => document.querySelector(s);

  const BARREL = 30;          // Rohrlänge (wie server/constants.js)
  const MODE_LABELS = { ffa: 'Alle gegen alle', teams: '2 Teams', survival: 'Überleben' };

  const R = {
    meta: null,     // /api/replay-meta
    list: [],
    header: null,
    snaps: [],      // snap-Zeilen, nach t sortiert
    events: [],     // event-Zeilen, nach t sortiert
    duration: 0,
    time: 0,
    playing: false,
    speed: 1,
    nextEvent: 0,   // Index des nächsten noch nicht abgespielten Ereignisses
    scoreKey: '',
    loadToken: 0,
  };

  // ------------------------------------------------------------------ Hilfen

  function fmtTime(s) {
    const t = Math.max(0, Math.floor(s));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  }

  function message(text) {
    const el = $('#replay-msg');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  function entryLabel(e) {
    const d = e.startedAt ? new Date(e.startedAt) : null;
    const date = d && !Number.isNaN(d.getTime())
      ? d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : e.file;
    const src = e.source === 'replays' ? 'Showcase · ' : '';
    return `${src}${date} · ${MODE_LABELS[e.mode] || e.mode} · ${e.players.join(', ')} · ${fmtTime(e.durationS)}`;
  }

  /** Index des letzten Snapshots mit t <= time (binäre Suche). */
  function snapIndex(time) {
    const a = R.snaps;
    let lo = 0;
    let hi = a.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (a[mid].t <= time) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /** Erstes Ereignis mit t > time. */
  function eventIndexAfter(time) {
    let i = 0;
    while (i < R.events.length && R.events[i].t <= time) i++;
    return i;
  }

  // ------------------------------------------------------------------ Laden

  async function init() {
    try {
      const [meta, list] = await Promise.all([
        fetch('/api/replay-meta').then((r) => r.json()),
        fetch('/api/recordings').then((r) => r.json()),
      ]);
      R.meta = meta;
      R.list = Array.isArray(list) ? list : [];
    } catch (err) {
      message('Die Aufnahmen konnten nicht geladen werden. Läuft der Server?');
      return;
    }
    const sel = $('#replay-file');
    if (!R.list.length) {
      sel.innerHTML = '<option>Keine Aufnahmen vorhanden</option>';
      sel.disabled = true;
      message('Noch keine Aufnahmen vorhanden. Spiele eine Partie mit „Spiel aufzeichnen“ oder erzeuge ein Showcase mit ml/scripts/record_showcase.py.');
      return;
    }
    sel.innerHTML = R.list.map((e, i) => `<option value="${i}">${escapeHtml(entryLabel(e))}</option>`).join('');
    // Vorauswahl über ?file=<quelle>/<datei>
    const want = new URLSearchParams(location.search).get('file');
    const pre = want ? R.list.findIndex((e) => `${e.source}/${e.file}` === want) : -1;
    sel.value = String(pre >= 0 ? pre : 0);
    sel.addEventListener('change', () => load(R.list[Number(sel.value)]));
    load(R.list[Number(sel.value)]);
  }

  async function load(entry) {
    if (!entry) return;
    const token = ++R.loadToken;
    pause();
    $('#replay-play').disabled = true;
    $('#replay-time').disabled = true;
    message('Lade Aufnahme …');
    let text;
    try {
      const res = await fetch(`/api/recordings/${encodeURIComponent(entry.source)}/${encodeURIComponent(entry.file)}`);
      if (!res.ok) throw new Error(String(res.status));
      text = await res.text();
    } catch (err) {
      if (token === R.loadToken) message('Diese Aufnahme konnte nicht geladen werden.');
      return;
    }
    if (token !== R.loadToken) return; // inzwischen eine andere Datei gewählt
    if (!parse(text)) {
      message('Die Aufnahme enthält keine abspielbaren Daten.');
      return;
    }
    setupScene();
    message('');
    $('#replay-play').disabled = false;
    const range = $('#replay-time');
    range.disabled = false;
    range.max = String(R.duration);
    seek(0);
    play();
  }

  /** Zerlegt die JSONL-Datei; kaputte Zeilen (z. B. abgebrochene Aufnahme) werden übersprungen. */
  function parse(text) {
    R.header = null;
    R.snaps = [];
    R.events = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let obj;
      try { obj = JSON.parse(line); } catch (e) { continue; }
      if (obj.type === 'header') R.header = obj;
      else if (obj.type === 'snap') R.snaps.push(obj);
      else if (obj.type === 'event') R.events.push(obj);
    }
    if (!R.header || !R.header.map || !R.snaps.length) return false;
    R.snaps.sort((a, b) => a.t - b.t);
    R.events.sort((a, b) => a.t - b.t);
    R.duration = R.snaps[R.snaps.length - 1].t;
    return true;
  }

  /** Setzt den gemeinsamen Zustand so auf, wie render.js ihn aus der Startnachricht kennt. */
  function setupScene() {
    const m = R.meta;
    const h = R.header;
    S.meta = {
      arena: m.arena,
      grid: h.map.grid.map((row) => (Array.isArray(row) ? row.join('') : String(row))),
      spawns: h.map.spawns || [],
      mode: (h.settings && h.settings.mode) || 'ffa',
      colors: m.colors,
      teams: m.teams,
      powerupTypes: m.powerupTypes,
      consts: m.consts,
    };
    S.myId = null; // Zuschauer: kein eigener Panzer
    S.infoById = new Map();
    const used = new Set();
    for (const p of h.players || []) {
      S.infoById.set(p.id, { id: p.id, name: p.name, colorIndex: p.colorIndex, team: p.team, kind: p.kind, hex: m.colors[p.colorIndex].hex });
      used.add(p.colorIndex);
    }
    // Panzer, die erst später auftauchen (Wellen-Bots im Überlebensmodus), bekommen eine freie Farbe
    for (const s of R.snaps) {
      for (const tk of s.tanks) {
        if (S.infoById.has(tk.id)) continue;
        let ci = m.colors.length - 1;
        for (let i = m.colors.length - 1; i >= 0; i--) if (!used.has(i)) { ci = i; break; }
        S.infoById.set(tk.id, { id: tk.id, name: tk.name, colorIndex: ci, team: tk.team, kind: tk.kind, hex: m.colors[ci].hex });
      }
    }
    S.canvas = $('#game-canvas');
    S.ctx = S.canvas.getContext('2d');
    S.area = $('#game-area');
    S.recoil = new Map();
    S.trackPhase = new Map();
    S.puSeen = new Map();
    S.tagCache = new Map();
    S.startTime = performance.now();
    S.running = true;
    resetEffects();
    TG.render.resize();
    R.scoreKey = '';
  }

  function resetEffects() {
    S.particles = [];
    S.decals = [];
    S.shake = 0;
    if (S.meta && S.area) TG.render.buildBackground(); // Brandflecken entfernen
  }

  // ------------------------------------------------------------------ Steuerung

  function play() {
    if (!R.snaps.length) return;
    if (R.time >= R.duration) seek(0);
    R.playing = true;
    $('#replay-play').textContent = '❚❚ Pause';
  }

  function pause() {
    R.playing = false;
    $('#replay-play').textContent = '▶ Abspielen';
  }

  function seek(t) {
    R.time = Math.max(0, Math.min(R.duration, t));
    R.nextEvent = eventIndexAfter(R.time);
    if (S.meta && S.area) resetEffects();
    updateControls();
  }

  function updateControls() {
    $('#replay-time').value = String(R.time);
    $('#replay-clock').textContent = `${fmtTime(R.time)} / ${fmtTime(R.duration)}`;
  }

  $('#replay-play').addEventListener('click', () => (R.playing ? pause() : play()));
  $('#replay-speed').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    R.speed = Number(b.dataset.v) || 1;
    for (const x of document.querySelectorAll('#replay-speed button')) x.classList.toggle('active', x === b);
  });
  $('#replay-time').addEventListener('input', (e) => seek(Number(e.target.value)));
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.target.tagName === 'SELECT' || !R.snaps.length) return;
    e.preventDefault();
    if (R.playing) pause(); else play();
  });
  window.addEventListener('resize', () => S.meta && S.area && TG.render.resize());

  // ------------------------------------------------------------------ Darstellung

  /** Zeichenzustand für die Zeit R.time im Format von net.renderState(). */
  function renderState() {
    const i = snapIndex(R.time);
    const a = R.snaps[i];
    const b = R.snaps[Math.min(i + 1, R.snaps.length - 1)];
    const t = b.t === a.t ? 0 : Math.min(1, Math.max(0, (R.time - a.t) / (b.t - a.t)));
    const prev = new Map(a.tanks.map((k) => [k.id, k]));

    const tanks = [];
    for (const e of b.tanks) {
      const pa = prev.get(e.id);
      let x = e.x;
      let y = e.y;
      let ang = e.angle;
      let moving = false;
      if (pa && pa.alive === e.alive && Math.hypot(pa.x - e.x, pa.y - e.y) < 120) {
        x = lerp(pa.x, e.x, t);
        y = lerp(pa.y, e.y, t);
        ang = lerpAngle(pa.angle, e.angle, t);
        moving = Math.hypot(pa.x - e.x, pa.y - e.y) > 0.5;
      }
      const src = pa && t < 0.5 ? pa : e;
      tanks.push({
        id: e.id, x, y, a: ang,
        alive: !!src.alive, prot: e.protected > 0, moving,
        respawn: 0, shield: e.shield, rapid: e.rapid, speed: e.speed,
        ricochet: e.ricochet || 0, cloak: e.cloak || 0, mines: e.mines || 0,
        cloaked: e.cloak > 0 && !(e.revealed > 0),
      });
    }

    const colorOfOwner = (id) => (S.infoById.get(id) || { colorIndex: 0 }).colorIndex;
    const next = new Map(b.bullets.map((k) => [k.id, k]));
    const bullets = [];
    const dt = R.time - a.t;
    for (const e of a.bullets) {
      const nb = next.get(e.id);
      if (nb && a !== b) bullets.push({ x: lerp(e.x, nb.x, t), y: lerp(e.y, nb.y, t), vx: e.vx, vy: e.vy, c: colorOfOwner(e.owner) });
      else if (a === b || t < 0.5) bullets.push({ x: e.x + e.vx * dt, y: e.y + e.vy * dt, vx: e.vx, vy: e.vy, c: colorOfOwner(e.owner) });
    }

    const types = S.meta.powerupTypes || [];
    const powerups = (b.powerups || []).map((u) => [u.id, u.x, u.y, Math.max(0, types.indexOf(u.type))]);
    const mines = (b.mines || []).map((mn) => [mn.id, mn.x, mn.y, 1]); // Zuschauer sieht alle Minen
    return { tanks, bullets, powerups, mines, tl: null, br: null, snap: b };
  }

  /** Spielt die Ereignisse bis R.time als Effekte ab (nur beim normalen Abspielen). */
  function playEvents(rs) {
    const pos = new Map(rs.tanks.map((k) => [k.id, k]));
    const colorOf = (id) => (S.infoById.get(id) || { hex: '#ffffff' }).hex;
    const PU = TG.consts.PU_INFO;
    while (R.nextEvent < R.events.length && R.events[R.nextEvent].t <= R.time) {
      const ev = R.events[R.nextEvent++];
      const d = ev.data || {};
      try {
        if (ev.name === 'kill') {
          TG.fx.explosion(d.x, d.y, colorOf(d.victim));
          S.shake = Math.max(S.shake, 6);
        } else if (ev.name === 'shot') {
          const tk = pos.get(d.tank);
          S.recoil.set(d.tank, performance.now());
          if (tk) TG.fx.muzzleFlash(tk.x + Math.cos(tk.a) * BARREL, tk.y + Math.sin(tk.a) * BARREL, tk.a, colorOf(d.tank));
        } else if (ev.name === 'pick') {
          const tk = pos.get(d.tank);
          const info = PU[(S.meta.powerupTypes || []).indexOf(d.type)];
          if (tk && info) {
            TG.fx.ring(tk.x, tk.y, info.color, 8, 55, 0.5, 3);
            TG.fx.floater(tk.x, tk.y - 30, '+' + info.label, info.color);
          }
        } else if (ev.name === 'spawn') {
          TG.fx.ring(d.x, d.y, colorOf(d.tank), 60, 22, 0.45, 3);
          TG.fx.glow(d.x, d.y, colorOf(d.tank), 90, 0.5);
        }
      } catch (err) { /* Effektfehler dürfen das Abspielen nie stoppen */ }
    }
  }

  /** Punktestand aus dem aktuellen Snapshot (nur neu zeichnen, wenn sich etwas ändert). */
  function renderScores(snap) {
    const rows = snap.tanks
      .map((k) => ({ k, info: S.infoById.get(k.id) }))
      .filter((r) => r.info)
      .sort((x, y) => y.k.kills - x.k.kills || x.k.deaths - y.k.deaths);
    const key = rows.map((r) => `${r.k.id}:${r.k.kills}:${r.k.deaths}`).join('|');
    if (key === R.scoreKey) return;
    R.scoreKey = key;
    $('#replay-scores').innerHTML = rows.map(({ k, info }) =>
      `<div class="score-chip"><span class="dot" style="--c:${info.hex}"></span><span class="nm">${escapeHtml(info.name)}</span>` +
      `<span class="pts" title="Abschüsse / Tode">${k.kills} / ${k.deaths}</span></div>`).join('');
  }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!R.snaps.length || !S.meta || !S.ctx) return;
    const advancing = R.playing;
    if (advancing) {
      R.time += dt * R.speed;
      if (R.time >= R.duration) {
        R.time = R.duration;
        pause();
      }
      updateControls();
    }
    const rs = renderState();
    if (advancing) playEvents(rs);
    TG.fx.updateParticles(dt * (advancing ? R.speed : 1));
    TG.render.draw(rs, now, dt);
    renderScores(rs.snap);
  }

  requestAnimationFrame(frame);
  init();
})();
