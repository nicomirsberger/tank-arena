/**
 * MLP-Policy: lädt ein von Python exportiertes Modell (JSON) und rechnet den Vorwärtsdurchlauf in reinem JS.
 * Ungültige Dateien führen nie zu Abstürzen: loadModel liefert dann null (mit deutscher Warnung).
 */
const fs = require('fs');
const { FEATURE_NAMES, FEATURES_VERSION } = require('../features');
const { ACTION_COUNT } = require('../actions');
const { explainDecision } = require('../explain');

/**
 * Temperatur von Mirror und Elite im Spiel; auch Voreinstellung im Headless-Runner (Turnier, Evolution).
 * 1 = Aktionen so oft wie gelernt. Kleiner (oder greedy = immer die wahrscheinlichste Aktion) unterdrückt
 * seltene Aktionen: Feuern ist nie die wahrscheinlichste Aktion, ein greedy-Bot schießt daher nie.
 */
const MODEL_TEMPERATURE = 1.0;

const isNumArray = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && Number.isFinite(v));

/** Prüft die Modellstruktur; liefert eine Fehlerbeschreibung oder null. */
function validateModel(m) {
  if (!m || typeof m !== 'object') return 'kein Objekt';
  if (m.format !== 'tank-mlp') return 'falsches Format';
  if (m.version !== 1) return 'unbekannte Version';
  if (m.featuresVersion !== FEATURES_VERSION) {
    return `Merkmalsversion ${m.featuresVersion} passt nicht zum Spiel (${FEATURES_VERSION}), bitte neu trainieren`;
  }
  if (!Array.isArray(m.features) || m.features.length === 0) return 'keine Merkmale';
  const unknown = m.features.find((f) => !FEATURE_NAMES.includes(f));
  if (unknown !== undefined) return `unbekanntes Merkmal "${unknown}"`;
  const n = m.features.length;
  if (!isNumArray(m.mean, n) || !isNumArray(m.std, n)) return 'mean/std passen nicht zu den Merkmalen';
  if (!Array.isArray(m.layers) || m.layers.length === 0) return 'keine Schichten';
  let width = n;
  for (const [i, L] of m.layers.entries()) {
    if (!L || !Array.isArray(L.W) || !Array.isArray(L.b) || L.W.length === 0 || L.W.length !== L.b.length) return `Schicht ${i}: ungültige Form`;
    if (!L.W.every((row) => isNumArray(row, width))) return `Schicht ${i}: Gewichte passen nicht zur Eingabegröße`;
    if (!isNumArray(L.b, L.b.length)) return `Schicht ${i}: ungültiger Bias`;
    const last = i === m.layers.length - 1;
    if (L.activation !== (last ? 'softmax' : 'relu')) return `Schicht ${i}: ungültige Aktivierung`;
    width = L.W.length;
  }
  if (width !== ACTION_COUNT) return `Ausgabe hat ${width} statt ${ACTION_COUNT} Aktionen`;
  return null;
}

/** Lädt ein Modell aus Pfad oder Objekt; null (und Warnung) bei fehlender/defekter Datei. */
function loadModel(pathOrObject) {
  const label = typeof pathOrObject === 'string' ? pathOrObject : 'Modell';
  let m = pathOrObject;
  if (typeof pathOrObject === 'string') {
    try {
      m = JSON.parse(fs.readFileSync(pathOrObject, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') console.warn(`Modell ${label} nicht gefunden – Stufe bleibt gesperrt.`);
      else console.warn(`Modell ${label} nicht lesbar (${err.message}) – Stufe bleibt gesperrt.`);
      return null;
    }
  }
  const problem = validateModel(m);
  if (problem) {
    console.warn(`Modell ${label} ungültig (${problem}) – Stufe bleibt gesperrt.`);
    return null;
  }
  return m;
}

/** Vorwärtsdurchlauf auf einem fertigen Merkmalsvektor (in Modellreihenfolge, schon normalisiert). */
function forward(model, x) {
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
    a = out;
  }
  return a;
}

function argmax(p) {
  let best = 0;
  for (let i = 1; i < p.length; i++) if (p[i] > p[best]) best = i;
  return best;
}

/** Zieht einen Index aus p^(1/T) (T<1 schärft die Verteilung). */
function sample(probs, temperature, r) {
  const w = probs.map((p) => Math.pow(p, 1 / temperature));
  const total = w.reduce((a, b) => a + b, 0);
  let t = r * total;
  for (let i = 0; i < w.length; i++) {
    t -= w[i];
    if (t < 0) return i;
  }
  return argmax(probs);
}

function createMlpPolicy(model, { temperature = MODEL_TEMPERATURE, greedy = false, label = 'Modell' } = {}) {
  const idx = model.features.map((f) => FEATURE_NAMES.indexOf(f));
  const std = model.std.map((s) => (Math.abs(s) < 1e-8 ? 1 : s));
  return {
    name: 'mlp',
    decide(view, features, rng, { explain = false } = {}) {
      const x = idx.map((j, i) => (features[j] - model.mean[i]) / std[i]);
      const probs = forward(model, x);
      const action = greedy ? argmax(probs) : sample(probs, temperature, rng ? rng() : Math.random());
      const out = { action, probs, label };
      if (explain) out.explain = explainDecision(model, x, action);
      return out;
    },
  };
}

module.exports = { loadModel, createMlpPolicy, forward, validateModel, MODEL_TEMPERATURE };
