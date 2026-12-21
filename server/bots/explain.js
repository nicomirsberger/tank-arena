/**
 * Erklärbarkeit: welche Eingabegruppen haben die gewählte Aktion am stärksten beeinflusst?
 * Methode: Gradient der Log-Wahrscheinlichkeit der Aktion nach der (normierten) Eingabe, mal Eingabe.
 * Beträge werden je Merkmalsgruppe summiert und auf Summe 1 normiert.
 */

/** Regeln in Reihenfolge, die erste passende gewinnt: [Muster, Gruppenbezeichnung]. */
const GROUP_RULES = [
  [/^enemy\d+_los$/, 'Gegner in Schusslinie'],
  [/^enemy\d+_aiming$/, 'Gegner zielt auf mich'],
  [/^enemy\d+/, 'Gegnerposition'],
  [/^ray\d+/, 'Wandabstand'],
  [/^bullet\d+/, 'Kugel in der Nähe'],
  [/^powerup/, 'Power-up'],
  [/^prev_/, 'Vorige Tasten'],
  [/^self_(cooldown_ready|bullets_ratio)$/, 'Waffe bereit'],
  [/^self_/, 'Eigener Zustand'],
];

/** Alle Gruppenbezeichnungen (Schlüssel = Bezeichnung). */
const FEATURE_GROUP_LABELS = Object.fromEntries(GROUP_RULES.map(([, label]) => [label, true]));

/** Gruppenbezeichnung eines Merkmals; unbekannte Merkmale fallen auf „Sonstiges“. */
function groupOf(feature) {
  for (const [re, label] of GROUP_RULES) if (re.test(feature)) return label;
  return 'Sonstiges';
}

/** Vorwärtsdurchlauf mit Zwischenergebnissen: Liste der Schichtausgaben (Index 0 = Eingabe). */
function forwardTrace(model, x) {
  const acts = [x];
  let a = x;
  for (const L of model.layers) {
    const out = new Array(L.W.length);
    for (let o = 0; o < L.W.length; o++) {
      const row = L.W[o];
      let s = L.b[o];
      for (let i = 0; i < row.length; i++) s += row[i] * a[i];
      out[o] = L.activation === 'relu' ? Math.max(0, s) : s;
    }
    if (L.activation === 'softmax') {
      const mx = Math.max(...out);
      let sum = 0;
      for (let o = 0; o < out.length; o++) { out[o] = Math.exp(out[o] - mx); sum += out[o]; }
      for (let o = 0; o < out.length; o++) out[o] /= sum;
    }
    acts.push(out);
    a = out;
  }
  return acts;
}

/**
 * @param {object} model  gültiges tank-mlp-Modell
 * @param {number[]} x    normierte Eingabe in Modellreihenfolge
 * @param {number} action gewählte Aktion
 * @returns {Array<[string, number]>} Top-k Gruppen mit Anteilen (Summe 1, 2 Stellen); [] ohne Einfluss
 */
function explainDecision(model, x, action, k = 3) {
  const acts = forwardTrace(model, x);
  const probs = acts[acts.length - 1];
  // d log p_a / d z = onehot(a) - p (z = Logits vor Softmax)
  let g = probs.map((p, i) => (i === action ? 1 : 0) - p);
  for (let l = model.layers.length - 1; l >= 0; l--) {
    const L = model.layers[l];
    if (L.activation === 'relu') g = g.map((v, o) => (acts[l + 1][o] > 0 ? v : 0));
    const prev = new Array(L.W[0].length).fill(0);
    for (let o = 0; o < L.W.length; o++) {
      if (g[o] === 0) continue;
      const row = L.W[o];
      for (let i = 0; i < row.length; i++) prev[i] += row[i] * g[o];
    }
    g = prev;
  }
  const sums = new Map();
  for (let i = 0; i < model.features.length; i++) {
    const v = Math.abs(g[i] * x[i]);
    if (!Number.isFinite(v) || v === 0) continue;
    const label = groupOf(model.features[i]);
    sums.set(label, (sums.get(label) || 0) + v);
  }
  const total = [...sums.values()].reduce((a, b) => a + b, 0);
  if (!(total > 0)) return [];
  return [...sums.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([label, v]) => [label, Math.round((v / total) * 100) / 100]);
}

module.exports = { explainDecision, groupOf, FEATURE_GROUP_LABELS };
