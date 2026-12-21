/**
 * Tank Arena – App-Steuerung: WebSocket-Verbindung, Bildschirme,
 * Namenseingabe, Lobby (Spielerliste, Farben, Einstellungen, Teams)
 * und Ergebnisbildschirm.
 */
'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  const state = {
    ws: null,
    myId: null,
    phase: null,
    lobby: null,
    result: null,
    resultTimer: null,
  };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ------------------------------------------------------------------ Netzwerk

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}`);
    state.ws = ws;
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch (err) { return; }
      handle(msg);
    };
    ws.onclose = () => {
      if (window.TankGame) window.TankGame.stop();
      hideResults();
      showScreen('connect');
      $('#screen-connect p').textContent = 'Verbindung zum Server verloren. Seite neu laden, sobald der Server wieder läuft.';
      $('#screen-connect .spinner').classList.add('hidden');
    };
  }

  function send(obj) {
    // Zuschauer steuern keinen Panzer: Tasteneingaben gar nicht erst senden
    if (obj.t === 'input' && window.TankGame && window.TankGame.state.spectator) return;
    if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(obj));
  }
  window.Net = { send };

  function handle(msg) {
    switch (msg.t) {
      case 'hello':
        state.phase = msg.phase;
        showJoinUrl(msg.joinUrl, msg.joinUrls);
        showScreen(msg.phase === 'lobby' ? 'name' : 'wait');
        break;
      case 'phase':
        onPhase(msg.phase);
        break;
      case 'joinError':
        if (msg.code === 'busy') showScreen('wait');
        else $('#name-error').textContent = msg.msg;
        break;
      case 'joined':
        state.myId = msg.id;
        try { localStorage.setItem('tankArenaName', msg.name); } catch (e) { /* egal */ }
        showScreen('lobby');
        break;
      case 'lobby':
        state.lobby = msg;
        showJoinUrl(msg.joinUrl, msg.joinUrls);
        renderLobby();
        if (state.result) renderResultButton();
        break;
      case 'error':
        toast(msg.msg);
        break;
      case 'start':
        hideResults();
        showScreen('game');
        window.TankGame.start(msg, state.myId);
        break;
      case 's':
        window.TankGame.onState(msg);
        break;
      case 'sc':
        window.TankGame.onScores(msg);
        break;
      case 'end':
        window.TankGame.onEnd(msg);
        state.result = msg;
        // Kurz warten, damit die letzte Explosion noch zu sehen ist
        clearTimeout(state.resultTimer);
        state.resultTimer = setTimeout(() => showResults(msg), 1400);
        break;
      default:
        break;
    }
  }

  function onPhase(phase) {
    state.phase = phase;
    if (!state.myId) {
      // Noch nicht beigetreten: warten bzw. Namenseingabe freigeben
      showScreen(phase === 'lobby' ? 'name' : 'wait');
      return;
    }
    if (phase === 'lobby') {
      window.TankGame.stop();
      hideResults();
      showScreen('lobby');
    }
  }

  // ------------------------------------------------------------------ Bildschirme

  function showScreen(name) {
    for (const el of $$('.screen')) el.classList.toggle('active', el.id === 'screen-' + name);
    if (name === 'name') {
      const input = $('#name-input');
      if (!input.value) {
        try { input.value = localStorage.getItem('tankArenaName') || ''; } catch (e) { /* egal */ }
      }
      setTimeout(() => input.focus(), 50);
    }
  }

  let toastTimer = null;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  // ------------------------------------------------------------------ Adresse für Mitspieler

  function showJoinUrl(url, all) {
    $('#join-box').classList.toggle('hidden', !url);
    $('#name-join').classList.toggle('hidden', !url);
    const alts = (all || []).filter((u) => u !== url);
    $('#join-alt').classList.toggle('hidden', !url || alts.length === 0);
    if (alts.length) {
      $('#join-alt').innerHTML = 'Klappt die Adresse nicht? Alternativ: ' + alts.map((u) => `<code>${escapeHtml(u)}</code>`).join(' · ');
    }
    if (!url) return;
    $('#join-url').textContent = url;
    $('#name-join').innerHTML = `Mitspieler öffnen im selben WLAN: <code>${escapeHtml(url)}</code>`;
  }

  /** In die Zwischenablage kopieren – mit Rückfallweg für http:// im LAN (kein "sicherer Kontext"). */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) resolve(); else reject(new Error('copy'));
    });
  }

  $('#btn-copy').addEventListener('click', () => {
    const url = $('#join-url').textContent;
    copyText(url)
      .then(() => toast('Adresse kopiert – schick sie deinen Mitspielern.'))
      .catch(() => toast('Kopieren nicht möglich – bitte die Adresse abschreiben.'));
  });

  // ------------------------------------------------------------------ Namenseingabe

  $('#name-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#name-input').value.trim();
    if (!name) {
      $('#name-error').textContent = 'Bitte gib einen Namen ein.';
      return;
    }
    $('#name-error').textContent = '';
    send({ t: 'join', name });
  });

  // ------------------------------------------------------------------ Lobby

  function isHost() {
    return state.lobby && state.lobby.hostId === state.myId;
  }

  function renderLobby() {
    const L = state.lobby;
    if (!L || !state.myId) return;
    const host = isHost();
    const colors = L.colors;
    const teams = L.teams;
    const s = L.settings;

    $('#lobby-count').textContent = `${L.players.length} / ${L.maxPlayers} Spieler`;

    // Spielerliste
    let html = '';
    for (const p of L.players) {
      const c = colors[p.colorIndex].hex;
      const badges = [];
      if (s.mode === 'teams' && p.team !== null) {
        badges.push(`<span class="badge team" style="--tc:${teams[p.team].hex}">${escapeHtml(teams[p.team].name)}</span>`);
      }
      if (p.id === L.hostId) badges.push('<span class="badge host">Host</span>');
      if (p.id === state.myId) badges.push('<span class="badge you">Du</span>');
      if (p.spectator) badges.push('<span class="badge spectator">Zuschauer</span>');
      let controls = '';
      if (p.kind === 'bot') {
        badges.push('<span class="badge bot">Bot</span>');
        if (host) {
          controls = `<select class="bot-select" data-bot="${p.id}" aria-label="Stufe von ${escapeHtml(p.name)}">${botOptions(L, p.level)}</select>` +
            `<button type="button" class="btn ghost small bot-remove" data-remove="${p.id}" title="Bot entfernen" aria-label="Bot ${escapeHtml(p.name)} entfernen">✕</button>`;
        }
      }
      html += `<li class="${p.id === state.myId ? 'me' : ''}"><span class="dot" style="--c:${c}"></span><span class="name">${escapeHtml(p.name)}</span>${badges.join('')}${controls}</li>`;
    }
    const tankCount = L.players.filter((p) => !p.spectator).length;
    if (tankCount < 2 && s.mode !== 'survival') html += '<li class="empty-slot">Warte auf weitere Spieler oder füge einen Bot hinzu …</li>';
    $('#player-list').innerHTML = html;

    // Bot hinzufügen (nur Host)
    const botBox = $('#bot-add');
    const survival = s.mode === 'survival';
    botBox.classList.toggle('hidden', !host || survival);
    $('#bot-survival-hint').classList.toggle('hidden', !survival);
    if (host && !survival) {
      const sel = $('#bot-level');
      const keep = sel.value;
      sel.innerHTML = botOptions(L, keep || 'rookie');
      $('#btn-add-bot').disabled = L.players.length >= L.maxPlayers;
    }

    // Nur zuschauen (im Überlebensmodus gesperrt; Ausschalten geht immer)
    const me = L.players.find((p) => p.id === state.myId);
    const spectating = !!(me && me.spectator);
    const chk = $('#chk-spectate');
    chk.checked = spectating;
    chk.disabled = survival && !spectating;
    $('#spectate-box').classList.toggle('disabled', chk.disabled);
    $('#spectate-box').title = chk.disabled ? 'Im Überlebensmodus kann man nicht nur zuschauen.' : '';

    // Farbpalette
    const owners = new Map(L.players.map((p) => [p.colorIndex, p]));
    $('#palette').innerHTML = colors.map((c, i) => {
      const owner = owners.get(i);
      const mine = me && me.colorIndex === i;
      const taken = owner && !mine;
      const title = taken ? `${c.name} – vergeben an ${owner.name}` : c.name;
      return `<button type="button" class="swatch${mine ? ' selected' : ''}" style="--c:${c.hex}" data-color="${i}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" ${taken ? 'disabled' : ''}>${taken ? `<span class="taken">${escapeHtml(owner.name.charAt(0).toUpperCase())}</span>` : ''}</button>`;
    }).join('');

    // Einstellungen
    const settingsCard = $('#seg-mode').closest('.card');
    settingsCard.classList.toggle('locked', !host);
    $('#host-lock').classList.toggle('hidden', host);
    setSegment('#seg-mode', s.mode, host);
    setSegment('#seg-wintype', s.winType, host);
    $('#set-wintype').classList.toggle('hidden', survival);
    $('#set-value').classList.toggle('hidden', survival);
    $('#survival-hint').classList.toggle('hidden', !survival);
    $('#chk-record').checked = s.record !== false;
    $('#chk-record').disabled = !host;
    const isKills = s.winType === 'kills';
    $('#value-label').textContent = isKills ? 'Abschüsse bis zum Sieg' : 'Zeitlimit';
    const opts = isKills ? L.killOptions : L.timeOptions;
    const cur = isKills ? s.kills : s.minutes;
    $('#chips-value').innerHTML = opts.map((v) =>
      `<button type="button" data-v="${v}" class="${v === cur ? 'active' : ''}" ${host ? '' : 'disabled'}>${isKills ? v : v + ' Min'}</button>`).join('');

    // Teams
    const teamsPanel = $('#teams-panel');
    teamsPanel.classList.toggle('hidden', s.mode !== 'teams');
    if (s.mode === 'teams') {
      for (const t of [0, 1]) {
        const col = $('#team-col-' + t);
        col.style.setProperty('--tc', teams[t].hex);
        const members = L.players.filter((p) => p.team === t);
        col.querySelector('h4').innerHTML = `<span>Team ${escapeHtml(teams[t].name)}</span><span>${members.length}</span>`;
        col.querySelector('ul').innerHTML = members.map((p) =>
          `<li><span class="dot" style="--c:${colors[p.colorIndex].hex}"></span>${escapeHtml(p.name)}${p.id === state.myId ? ' <span class="badge you">Du</span>' : ''}</li>`).join('');
      }
      $('#btn-shuffle').disabled = !host;
      $('#btn-shuffle').classList.toggle('hidden', !host);
    }

    // Start-Button
    const min = L.minPlayers;
    const enough = tankCount >= min;
    const someoneSpectates = L.players.some((p) => p.spectator);
    const btn = $('#btn-start');
    btn.disabled = !host || !enough || (survival && someoneSpectates);
    btn.classList.toggle('hidden', !host);
    let hint = '';
    if (survival && someoneSpectates) hint = 'Im Überlebensmodus spielen alle mit – „Nur zuschauen“ ausschalten.';
    else if (!enough) hint = s.mode === 'teams' ? `Für 2 Teams werden mindestens 4 Spieler benötigt (${tankCount}/4) – Bots zählen mit, Zuschauer nicht.` : 'Mindestens 2 Panzer werden benötigt – füge einen Bot hinzu (Zuschauer zählen nicht).';
    else if (!host) {
      const h = L.players.find((p) => p.id === L.hostId);
      hint = `Warte, bis ${h ? h.name : 'der Host'} das Spiel startet …`;
    } else hint = 'Alle bereit? Dann los!';
    $('#start-hint').textContent = hint;
  }

  function botOptions(L, selected) {
    return L.botLevels.map((l) =>
      `<option value="${l.id}" ${l.id === selected ? 'selected' : ''} ${l.available ? '' : 'disabled title="Noch nicht trainiert"'}>${escapeHtml(l.label)}${l.available ? '' : ' (nicht trainiert)'}</option>`).join('');
  }

  function setSegment(sel, value, enabled) {
    for (const b of $$(sel + ' button')) {
      b.classList.toggle('active', b.dataset.v === value);
      b.disabled = !enabled;
    }
  }

  function sendSettings(patch) {
    if (!isHost()) return;
    send({ t: 'settings', ...state.lobby.settings, ...patch });
  }

  $('#palette').addEventListener('click', (e) => {
    const b = e.target.closest('.swatch');
    if (!b || b.disabled) return;
    send({ t: 'color', color: Number(b.dataset.color) });
  });
  $('#seg-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && !b.disabled) sendSettings({ mode: b.dataset.v });
  });
  $('#seg-wintype').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && !b.disabled) sendSettings({ winType: b.dataset.v });
  });
  $('#chk-record').addEventListener('change', (e) => sendSettings({ record: e.target.checked }));
  $('#chk-spectate').addEventListener('change', (e) => send({ t: 'spectate', on: e.target.checked }));
  $('#chips-value').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const v = Number(b.dataset.v);
    sendSettings(state.lobby.settings.winType === 'kills' ? { kills: v } : { minutes: v });
  });
  $('#btn-add-bot').addEventListener('click', () => send({ t: 'addBot', level: $('#bot-level').value }));
  $('#player-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove]');
    if (b) send({ t: 'removeBot', id: Number(b.dataset.remove) });
  });
  $('#player-list').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-bot]');
    if (sel) send({ t: 'botLevel', id: Number(sel.dataset.bot), level: sel.value });
  });
  $('#btn-shuffle').addEventListener('click', () => send({ t: 'shuffle' }));
  $('#btn-start').addEventListener('click', () => send({ t: 'start' }));

  // ------------------------------------------------------------------ Ergebnis

  function showResults(r) {
    const L = state.lobby;
    const colors = (L && L.colors) || [];
    const teams = (L && L.teams) || [];
    const title = $('#results-title');
    const nameOf = (id) => (r.ranking.find((p) => p.id === id) || {}).name || '?';

    if (r.winner.type === 'survival') {
      title.textContent = `Welle ${r.waves} erreicht`;
    } else if (r.winner.type === 'player') {
      const w = r.ranking.find((p) => p.id === r.winner.id);
      title.innerHTML = `<span style="color:${colors[w.colorIndex].hex}">${escapeHtml(w.name)}</span> gewinnt!`;
    } else if (r.winner.type === 'team') {
      const t = teams[r.winner.team];
      title.innerHTML = `<span style="color:${t.hex}">Team ${escapeHtml(t.name)}</span> gewinnt!`;
    } else if (r.winner.ids && r.winner.ids.length) {
      title.textContent = 'Unentschieden!';
    } else {
      title.textContent = 'Unentschieden!';
    }

    let sub = '';
    if (r.reason === 'survival') sub = 'Alle Panzer sind ausgeschieden.';
    else if (r.reason === 'players') sub = 'Die Partie wurde beendet, weil zu wenige Spieler übrig sind.';
    else if (r.reason === 'time') sub = 'Die Zeit ist abgelaufen.';
    else sub = 'Das Abschussziel wurde erreicht.';
    if (r.winner.type === 'draw' && r.winner.ids) sub += ' Gleichstand zwischen ' + r.winner.ids.map((id) => nameOf(id)).join(', ') + '.';
    $('#results-sub').textContent = sub;

    const teamBox = $('#results-teams');
    if (r.mode === 'teams') {
      teamBox.innerHTML = [0, 1].map((t) =>
        `<div class="team-score" style="--tc:${teams[t].hex}">Team ${escapeHtml(teams[t].name)} · ${r.teamScores[t]}</div>`).join('');
      teamBox.classList.remove('hidden');
    } else {
      teamBox.innerHTML = '';
      teamBox.classList.add('hidden');
    }

    $('#results-body').innerHTML = r.ranking.map((p, i) => {
      const teamBadge = r.mode === 'teams' && p.team !== null
        ? ` <span class="badge team" style="--tc:${teams[p.team].hex}">${escapeHtml(teams[p.team].name)}</span>` : '';
      const cls = [i === 0 && r.winner.type === 'player' ? 'first' : '', p.id === state.myId ? 'me' : ''].join(' ');
      return `<tr class="${cls}"><td>${i + 1}</td><td><span class="pl"><span class="dot" style="--c:${colors[p.colorIndex].hex}"></span>${escapeHtml(p.name)}${teamBadge}${p.connected ? '' : ' <span class="off">(getrennt)</span>'}</span></td><td>${p.kills}</td><td>${p.deaths}</td></tr>`;
    }).join('');

    renderResultButton();
    $('#results').classList.remove('hidden');
  }

  function renderResultButton() {
    const host = isHost();
    $('#btn-lobby').classList.toggle('hidden', !host);
    $('#results-wait').classList.toggle('hidden', host);
  }

  function hideResults() {
    clearTimeout(state.resultTimer);
    state.result = null;
    $('#results').classList.add('hidden');
  }

  $('#btn-lobby').addEventListener('click', () => send({ t: 'toLobby' }));

  connect();
})();
