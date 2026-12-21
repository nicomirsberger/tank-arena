/**
 * Tank Arena – HUD: Status, Power-up-Anzeige, Punktestand, Abschussliste.
 */
'use strict';

window.TankGame = window.TankGame || {};

(() => {
  const TG = window.TankGame;
  const S = TG.state;
  const { escapeHtml, colorOf, nameOf } = TG.util;
  const { PU_INFO, PU_SVG } = TG.consts;

  function buildPowerupHud() {
    S.hudEl.powerups.innerHTML = '';
    S.hudEl.pu = PU_INFO.map((info) => {
      const el = document.createElement('div');
      el.className = 'pu-item hidden';
      el.style.setProperty('--pc', info.color);
      el.innerHTML = `<div class="pu-icon"><svg viewBox="-12 -12 24 24" width="18" height="18">${PU_SVG[info.key]}</svg></div>
        <div class="pu-body"><div class="pu-top"><span>${info.label}</span><span class="sec"></span></div><div class="pu-bar"><i></i></div></div>`;
      S.hudEl.powerups.appendChild(el);
      return { el, sec: el.querySelector('.sec'), bar: el.querySelector('.pu-bar i'), last: -1 };
    });
  }

  let lastStatus = '';
  function updateHud(rs) {
    // Zeit / Ziel
    let status;
    let urgent = false;
    if (S.meta.mode === 'survival') {
      const sv = S.sv;
      const max = S.meta.consts.survivalLives || 3;
      const lives = sv && sv.lives[S.myId] !== undefined ? sv.lives[S.myId] : max;
      const hearts = '♥'.repeat(lives) + '<span class="lost">' + '♥'.repeat(Math.max(0, max - lives)) + '</span>';
      status = `<span class="lbl">Welle</span> ${sv ? sv.wave : 1} <span class="hearts" aria-label="${lives} Leben">${hearts}</span>`;
      if (sv && sv.nextIn > 0) status += ` <span class="lbl">Nächste in</span> ${Math.ceil(sv.nextIn)} s`;
    } else if (S.meta.winType === 'time') {
      const tl = rs && rs.tl !== null && rs.tl !== undefined ? rs.tl : S.meta.target * 60;
      const sec = Math.ceil(tl);
      status = `<span class="lbl">Zeit</span> ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      urgent = sec <= 30;
    } else {
      status = `<span class="lbl">Ziel</span> ${S.meta.target} Abschüsse`;
    }
    if (S.spectator) status = `<span class="spectator-tag">Zuschauer</span> ${status}`;
    if (status !== lastStatus) {
      S.hudEl.status.innerHTML = status;
      S.hudEl.status.classList.toggle('urgent', urgent);
      lastStatus = status;
    }
    if (!rs) return;

    const me = rs.tanks.find((t) => t.id === S.myId);
    // Power-up-Anzeige
    const vals = me && me.alive ? [me.shield, me.rapid, me.speed, me.ricochet, me.mines, me.cloak] : [0, 0, 0, 0, 0, 0];
    const dur = S.meta.consts.powerupDuration;
    const cloakDur = S.meta.consts.cloakDuration || 5;
    const MINE_MAX = 3;
    S.hudEl.pu.forEach((p, i) => {
      const v = vals[i];
      const key = i === 4 ? v : Math.round(v * 10);
      if (key === p.last) return;
      p.last = key;
      p.el.classList.toggle('hidden', v <= 0);
      if (v > 0) {
        if (i === 4) { // Minen: Anzahl statt Zeit
          p.sec.textContent = v + '×';
          p.bar.style.width = Math.min(100, (v / MINE_MAX) * 100) + '%';
        } else {
          p.sec.textContent = v.toFixed(1) + ' s';
          p.bar.style.width = Math.min(100, (v / (i === 5 ? cloakDur : dur)) * 100) + '%';
        }
      }
    });

    // Respawn-Hinweis
    if (me && !me.alive && !S.ended && S.meta.mode === 'survival' && S.sv && S.sv.lives[S.myId] === 0) {
      S.hudEl.respawn.innerHTML = `<div class="big">Ausgeschieden</div><div class="small">Du schaust den anderen zu</div>`;
      S.hudEl.respawn.classList.remove('hidden');
    } else if (me && !me.alive && !S.ended) {
      const killer = S.lastKiller && S.lastKiller !== S.myId ? nameOf(S.lastKiller) : null;
      S.hudEl.respawn.innerHTML = `<div class="big">${killer ? 'Abgeschossen von ' + escapeHtml(killer) : 'Abgeschossen'}</div>
        <div class="small">Respawn in ${Math.max(0, me.respawn).toFixed(1)} s</div>`;
      S.hudEl.respawn.classList.remove('hidden');
    } else {
      S.hudEl.respawn.classList.add('hidden');
    }
  }

  function renderScores(changed) {
    if (!S.hudEl.scores) return;
    const survival = S.meta.mode === 'survival';
    const list = [...S.infoById.values()].filter((p) => !survival || p.kind !== 'bot').map((p) => ({ ...p, ...(S.scores.get(p.id) || { kills: 0, deaths: 0, connected: true }) }));
    list.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
    const chip = (p) => {
      const teamHex = S.meta.mode === 'teams' && p.team !== null ? S.meta.teams[p.team].hex : null;
      const cls = ['score-chip', p.id === S.myId ? 'me' : '', p.connected ? '' : 'off', teamHex ? 'teamed' : '', changed && changed.has(p.id) ? 'bump' : ''].join(' ');
      return `<div class="${cls}" style="${teamHex ? '--tc:' + teamHex : ''}" title="${escapeHtml(p.name)}">
        <span class="dot" style="--c:${p.hex}"></span><span class="nm">${escapeHtml(p.name)}</span><span class="pts">${p.kills}</span></div>`;
    };
    let html = '';
    if (S.meta.mode === 'teams') {
      for (const team of [0, 1]) {
        const tm = S.meta.teams[team];
        html += `<div class="team-score" style="--tc:${tm.hex}">${escapeHtml(tm.name)} ${S.teamScores[team]}</div>`;
        html += list.filter((p) => p.team === team).map(chip).join('');
      }
    } else {
      html = list.map(chip).join('');
    }
    S.hudEl.scores.innerHTML = html;
  }

  function addKillfeed(killerId, victimId) {
    const v = `<b style="color:${colorOf(victimId)}">${escapeHtml(nameOf(victimId))}</b>`;
    let html;
    if (!killerId || killerId === victimId) html = `${v} hat sich selbst abgeschossen`;
    else html = `<b style="color:${colorOf(killerId)}">${escapeHtml(nameOf(killerId))}</b> hat ${v} abgeschossen`;
    addFeedHtml(html, killerId === S.myId || victimId === S.myId);
  }

  function addFeedHtml(html, mine) {
    const el = document.createElement('div');
    el.className = 'kf-item' + (mine ? ' me' : '');
    el.innerHTML = html;
    S.hudEl.killfeed.appendChild(el);
    while (S.hudEl.killfeed.children.length > 5) S.hudEl.killfeed.firstChild.remove();
    setTimeout(() => el.classList.add('out'), 5000);
    setTimeout(() => el.remove(), 5600);
  }

  TG.hud = { buildPowerupHud, updateHud, renderScores, addKillfeed, addFeedHtml };
})();
