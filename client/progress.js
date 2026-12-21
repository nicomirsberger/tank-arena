/* Fortschrittsseite: lädt /data/progress.json und zeichnet KPI-Kacheln und SVG-Diagramme (ohne Bibliotheken). */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const LEVEL_LABELS = { rookie: 'Rookie', soldier: 'Soldat', mirror: 'Spiegel', elite: 'Elite', adaptive: 'Adaptiv' };
  const LEVEL_COLORS = { rookie: '#8b95a9', soldier: '#fbbf24', mirror: '#22d3ee', elite: '#a66bff', adaptive: '#4ade80' };
  const FALLBACK_COLOR = '#ff5d6c';
  const EMPTY_TEXT = 'Noch keine Auswertung – führe Notebook 05 aus.';

  const label = (k) => {
    const m = /^elite_round_?(\d+)$/.exec(String(k));
    return m ? `Elite Runde ${m[1]}` : (LEVEL_LABELS[k] || String(k));
  };
  const dec = (v, d = 2) => (isNum(v) ? v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
  const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)} %`);
  const isNum = (v) => typeof v === 'number' && isFinite(v);

  function el(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  }
  function html(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /** "Schöne" Achsenschritte für den Bereich [min, max]. */
  function niceTicks(min, max, count) {
    if (max - min < 1e-9) { max = min + 1; }
    const raw = (max - min) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
    const ticks = [];
    for (let t = Math.floor(min / step) * step; t < max + step * 0.999; t += step) ticks.push(Math.round(t / step * 1e6) / 1e6 * step);
    return { ticks, lo: ticks[0], hi: ticks[ticks.length - 1] };
  }

  function newChart(w, h, title) {
    const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': title });
    svg.appendChild(el('title', {}, title));
    return svg;
  }

  /** Liniendiagramm. series: [{name,color,points:[{x,y}], dashed}]; xLabels optional (Index -> Text). */
  function lineChart(opts) {
    const W = 860, H = 300, m = { l: 52, r: 16, t: 14, b: 40 };
    const svg = newChart(W, H, opts.title);
    const all = opts.series.flatMap((s) => s.points);
    const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    const xmin = Math.min(...xs), xmax = Math.max(...xs);
    // yInclude: dieser Wert liegt immer im sichtbaren Bereich (z. B. die Soldat-Linie bei ELO 1000)
    const inc = opts.yInclude == null ? [] : [opts.yInclude];
    const yAxis = niceTicks(Math.min(...ys, ...inc, opts.yMin == null ? Infinity : opts.yMin), Math.max(...ys, ...inc), 5);
    const px = (x) => m.l + (xmax === xmin ? (W - m.l - m.r) / 2 : (x - xmin) / (xmax - xmin) * (W - m.l - m.r));
    const py = (y) => H - m.b - (y - yAxis.lo) / (yAxis.hi - yAxis.lo) * (H - m.t - m.b);
    for (const t of yAxis.ticks) {
      svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: py(t), y2: py(t), class: 'grid' }));
      svg.appendChild(el('text', { x: m.l - 8, y: py(t) + 4, 'text-anchor': 'end' }, String(Math.round(t * 100) / 100)));
    }
    svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, class: 'axis' }));
    const xTickCount = Math.min(8, new Set(xs).size);
    const xt = [...new Set(xs)].sort((a, b) => a - b);
    const stride = Math.max(1, Math.ceil(xt.length / xTickCount));
    xt.forEach((x, i) => {
      if (i % stride) return;
      svg.appendChild(el('text', { x: px(x), y: H - m.b + 18, 'text-anchor': 'middle' }, opts.xLabel ? opts.xLabel(x) : String(x)));
    });
    svg.appendChild(el('text', { x: (W + m.l) / 2, y: H - 4, 'text-anchor': 'middle' }, opts.xTitle));
    const yt = el('text', { x: 14, y: H / 2, 'text-anchor': 'middle', transform: `rotate(-90 14 ${H / 2})` }, opts.yTitle);
    svg.appendChild(yt);
    if (opts.refLine != null && opts.refLine >= yAxis.lo && opts.refLine <= yAxis.hi) {
      svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: py(opts.refLine), y2: py(opts.refLine), stroke: '#ff5d6c', 'stroke-dasharray': '2 4', 'stroke-opacity': 0.6 }));
    }
    for (const s of opts.series) {
      const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`).join(' ');
      svg.appendChild(el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': s.dashed ? '6 5' : 'none' }));
      for (const p of s.points) {
        // hohler Punkt (p.hollow) = z. B. nicht übernommene Elite-Runde
        const c = el('circle', { cx: px(p.x), cy: py(p.y), r: s.points.length > 40 ? 0 : 3.5, fill: p.hollow ? '#0b0f1a' : s.color, stroke: s.color, 'stroke-width': p.hollow ? 2 : 0 });
        c.appendChild(el('title', {}, `${s.name}: ${opts.xLabel ? opts.xLabel(p.x) : p.x}, ${Math.round(p.y * 100) / 100}`));
        svg.appendChild(c);
      }
    }
    return svg;
  }

  function legend(items) {
    const box = html('div', 'legend');
    for (const it of items) {
      const span = html('span', null, it.name);
      const dot = html('i');
      dot.style.background = it.color;
      span.prepend(dot);
      box.appendChild(span);
    }
    return box;
  }

  function card(title, note) {
    const c = html('section', 'chart-card glass');
    c.appendChild(html('h2', null, title));
    if (note) c.appendChild(html('p', 'note', note));
    return c;
  }

  function kpi(labelText, value, sub, cls) {
    const k = html('div', 'kpi glass');
    k.appendChild(html('div', 'label', labelText));
    k.appendChild(html('div', 'value' + (cls ? ' ' + cls : ''), value));
    if (sub) k.appendChild(html('div', 'sub', sub));
    return k;
  }

  function kpis(p) {
    const row = html('div', 'kpis');
    const mir = p.mirror || {};
    const crit = p.criteria || {};
    row.appendChild(kpi('Aufgezeichnete Partien', String(p.matchesRecorded ?? 0)));
    row.appendChild(kpi('Spielzeit', `${(p.hoursPlayed ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 1 })} h`));
    const cv = Array.isArray(mir.cvMacroF1) && isNum(mir.cvMacroF1[0]) ? mir.cvMacroF1 : null;
    row.appendChild(kpi('Spiegel Macro-F1', cv ? `${dec(cv[0])} ± ${dec(cv[1])}` : dec(mir.macroF1),
      cv ? `Kreuzvalidierung${mir.cvFolds ? ` (${mir.cvFolds} Folds)` : ''}${isNum(mir.macroF1) ? ` · Test ${dec(mir.macroF1)}` : ''}`
        : (isNum(mir.macroF1) ? 'Testpartien' : 'noch nicht gemessen (train_mirror.py --cv)')));
    row.appendChild(kpi('Spiegel F1 Feuern', dec(mir.fireF1),
      isNum(mir.fireF1) ? 'Wie gut sagt er deine Schüsse voraus? (0 bis 1)' : 'noch nicht gemessen'));
    row.appendChild(kpi('Spiegel-Genauigkeit', pct(mir.accuracy),
      `Basislinie ${pct(mir.baseline)}${mir.top3 != null ? ` · Top-3 ${pct(mir.top3)}` : ''}`));
    const ziel = (met, target, text) => kpi('Ziel', met ? 'erreicht' : 'offen', `${text} (Ziel ${pct(target)})`, met ? 'met' : 'unmet');
    row.appendChild(ziel(!!crit.mirrorMet, crit.mirrorTarget ?? 0.6, 'Spiegel ahmt dich nach'));
    row.appendChild(ziel(!!crit.eliteMet, crit.eliteTarget ?? 0.6, 'Elite schlägt Soldat und Spiegel'));
    return row;
  }

  function roundsCard(p) {
    const c = card('Elite: Punktquote je Runde', 'Jede Runde lernt der Elite aus seinen eigenen Partien. Gemessen auf denselben 40 Testpartien je Gegner (Sieg = 1, Unentschieden = ½); nicht übernommene Runden sind hohl markiert.');
    const rounds = p.eliteRounds.filter((r) => isNum(r.round));
    const pts = (key) => rounds.filter((r) => isNum(r[key])).map((r) => ({ x: r.round, y: r[key], hollow: r.accepted === false }));
    const series = [
      { name: 'gegen Soldat', color: '#a66bff', points: pts('vsSoldier') },
      { name: 'gegen Spiegel', color: '#22d3ee', dashed: true, points: pts('vsMirror') },
    ];
    c.appendChild(lineChart({ title: 'Punktquote je Runde', series, xTitle: 'Runde', yTitle: 'Punktquote', yMin: 0, refLine: (p.criteria || {}).eliteTarget }));
    c.appendChild(legend(series));
    const rejected = rounds.filter((r) => r.accepted === false).map((r) => r.round);
    if (rejected.length) c.appendChild(html('p', 'chart-note', `Nicht übernommen: Runde ${rejected.join(', ')}`));
    return c;
  }

  function fitnessCard(p) {
    const c = card('Elite: Fitness je Generation', 'Je höher, desto besser spielt der beste Kandidat (Abschüsse minus Tode plus Trefferquote).');
    const gens = (p.generations || []).filter((g) => isNum(g.gen) && isNum(g.best));
    if (!gens.length) { c.appendChild(html('p', 'chart-empty', 'Noch kein Elite-Training gelaufen (train_elite.py).')); return c; }
    const series = [
      { name: 'Bester Kandidat', color: '#a66bff', points: gens.map((g) => ({ x: g.gen, y: g.best })) },
      { name: 'Durchschnitt der Generation', color: '#22d3ee', dashed: true, points: gens.filter((g) => isNum(g.mean)).map((g) => ({ x: g.gen, y: g.mean })) },
    ];
    c.appendChild(lineChart({ title: 'Fitness je Generation', series, xTitle: 'Generation', yTitle: 'Fitness' }));
    c.appendChild(legend(series));
    return c;
  }

  function winRateCard(p) {
    const c = card('Siegquoten im Turnier', 'Anteil gewonnener 2-Minuten-Duelle; Balken mit 95-%-Wilson-Intervall. Rote Linie = Ziel.');
    const groups = (p.winRates || []).filter((w) => isNum(w.vsSoldier) || isNum(w.vsMirror));
    if (!groups.length) { c.appendChild(html('p', 'chart-empty', 'Noch kein Turnier ausgewertet.')); return c; }
    const W = 860, H = 300, m = { l: 52, r: 16, t: 14, b: 44 };
    const svg = newChart(W, H, 'Siegquoten mit Konfidenzintervall');
    const py = (v) => H - m.b - v * (H - m.t - m.b);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: py(t), y2: py(t), class: 'grid' }));
      svg.appendChild(el('text', { x: m.l - 8, y: py(t) + 4, 'text-anchor': 'end' }, pct(t)));
    }
    svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, class: 'axis' }));
    const target = (p.criteria && p.criteria.eliteTarget) || 0.6;
    svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: py(target), y2: py(target), stroke: '#ff5d6c', 'stroke-dasharray': '2 4', 'stroke-opacity': 0.7 }));
    const slot = (W - m.l - m.r) / groups.length;
    const barW = Math.min(52, slot / 3);
    const kinds = [['vsSoldier', 'vsSoldierCI', 'gegen Soldat', '#fbbf24'], ['vsMirror', 'vsMirrorCI', 'gegen Spiegel', '#22d3ee']];
    groups.forEach((g, i) => {
      const cx = m.l + slot * (i + 0.5);
      kinds.forEach(([key, ciKey, name, color], j) => {
        if (!isNum(g[key])) return;
        const x = cx + (j - 0.5) * (barW + 8) - barW / 2;
        const bar = el('rect', { x, y: py(g[key]), width: barW, height: Math.max(1, py(0) - py(g[key])), rx: 4, fill: color, 'fill-opacity': 0.85 });
        bar.appendChild(el('title', {}, `${label(g.entrant)} ${name}: ${pct(g[key])}`));
        svg.appendChild(bar);
        const ci = g[ciKey];
        if (Array.isArray(ci) && isNum(ci[0]) && isNum(ci[1])) {
          const mx = x + barW / 2;
          svg.appendChild(el('line', { x1: mx, x2: mx, y1: py(ci[0]), y2: py(ci[1]), stroke: '#e8ecf4', 'stroke-width': 1.5 }));
          for (const v of ci) svg.appendChild(el('line', { x1: mx - 5, x2: mx + 5, y1: py(v), y2: py(v), stroke: '#e8ecf4', 'stroke-width': 1.5 }));
        }
        svg.appendChild(el('text', { x: x + barW / 2, y: py(g[key]) - (Array.isArray(ci) && isNum(ci[1]) ? py(g[key]) - py(ci[1]) + 6 : 6), 'text-anchor': 'middle', style: 'fill:#e8ecf4' }, pct(g[key])));
      });
      svg.appendChild(el('text', { x: cx, y: H - m.b + 20, 'text-anchor': 'middle' }, label(g.entrant)));
    });
    c.appendChild(svg);
    c.appendChild(legend(kinds.map((k) => ({ name: k[2], color: k[3] }))));
    return c;
  }

  function eloRoundsCard(p) {
    const c = card('Elite: ELO je Trainingsrunde', 'ELO aus einem Turnier aller Stufen und gespeicherten Runden (Bradley-Terry, Soldat = 1000). Anders als die Siegquote gegen den Vorgänger zeigt die Kurve echten Fortschritt gegen einen festen Pool.');
    const rounds = ((p.elo || {}).rounds || []).filter((r) => isNum(r.round) && isNum(r.elo));
    if (!rounds.length) { c.appendChild(html('p', 'chart-empty', 'Noch keine ELO-Auswertung der Runden (python ml/scripts/evaluate.py).')); return c; }
    const series = [{ name: 'ELO der Runde', color: '#a66bff', points: rounds.map((r) => ({ x: r.round, y: r.elo })) }];
    c.appendChild(lineChart({ title: 'ELO je Trainingsrunde', series, xTitle: 'Runde', yTitle: 'ELO', refLine: 1000, yInclude: 1000 }));
    c.appendChild(html('p', 'chart-note', 'Rote Linie = Soldat (1000).'));
    return c;
  }

  function eloTableCard(p) {
    const c = card('ELO aller Teilnehmer', '95-%-Intervall per Bootstrap über die Turnierpartien. Überlappen sich zwei Intervalle stark, ist kein klarer Unterschied belegt.');
    const ratings = ((p.elo || {}).ratings || []).filter((r) => isNum(r.elo)).sort((a, b) => b.elo - a.elo);
    if (!ratings.length) { c.appendChild(html('p', 'chart-empty', 'Noch keine ELO-Auswertung (python ml/scripts/evaluate.py).')); return c; }
    const table = html('table', 'elo-table');
    const head = html('tr');
    for (const t of ['Rang', 'Teilnehmer', 'ELO', '95-%-Intervall']) head.appendChild(html('th', null, t));
    table.appendChild(head);
    ratings.forEach((r, i) => {
      const tr = html('tr');
      tr.appendChild(html('td', null, String(i + 1)));
      tr.appendChild(html('td', null, label(r.entrant)));
      tr.appendChild(html('td', 'num', String(Math.round(r.elo))));
      tr.appendChild(html('td', 'num', isNum(r.ci_lo) && isNum(r.ci_hi) ? `${Math.round(r.ci_lo)} – ${Math.round(r.ci_hi)}` : '–'));
      table.appendChild(tr);
    });
    c.appendChild(table);
    return c;
  }

  function kdCard(p) {
    const c = card('Dein K/D gegen die Bot-Stufen', 'Abschüsse geteilt durch Tode (mindestens 1) je Spieltag. Steigt die Kurve, wirst du besser – oder die Bots schwächer.');
    const rows = (p.ownerKd || []).filter((r) => isNum(r.kd) && r.date);
    if (!rows.length) { c.appendChild(html('p', 'chart-empty', 'Noch keine Partien gegen Bots aufgezeichnet.')); return c; }
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    const levels = [...new Set(rows.map((r) => r.level))];
    const series = levels.map((lv) => {
      const byDate = new Map();
      for (const r of rows.filter((x) => x.level === lv)) {
        const a = byDate.get(r.date) || []; a.push(r.kd); byDate.set(r.date, a);
      }
      return {
        name: label(lv), color: LEVEL_COLORS[lv] || FALLBACK_COLOR,
        points: [...byDate].map(([d, v]) => ({ x: dates.indexOf(d), y: v.reduce((s, n) => s + n, 0) / v.length })).sort((a, b) => a.x - b.x),
      };
    });
    c.appendChild(lineChart({
      title: 'K/D des Besitzers je Stufe', series, xTitle: 'Spieltag', yTitle: 'K/D', yMin: 0,
      refLine: 1, xLabel: (i) => { const [y, mo, d] = dates[i].split('-'); return `${d}.${mo}.`; },
    }));
    c.appendChild(legend(series));
    return c;
  }

  function render(p) {
    const root = document.getElementById('content');
    root.textContent = '';
    if (!p || p.matchesRecorded == null) {
      const e = html('div', 'empty card glass');
      e.appendChild(html('h2', null, 'Noch keine Auswertung'));
      e.appendChild(html('p', 'muted', EMPTY_TEXT));
      root.appendChild(e);
      return;
    }
    root.appendChild(kpis(p));
    root.appendChild((p.eliteRounds || []).length ? roundsCard(p) : fitnessCard(p));
    root.appendChild(eloRoundsCard(p));
    root.appendChild(winRateCard(p));
    root.appendChild(eloTableCard(p));
    root.appendChild(kdCard(p));
    if (p.generatedAt) {
      const d = new Date(p.generatedAt);
      root.appendChild(html('p', 'muted', `Stand: ${isNaN(d) ? p.generatedAt : d.toLocaleString('de-DE')}`));
    }
  }

  fetch('/data/progress.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then(render);
})();
