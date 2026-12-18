/** Kleine geometrische Hilfsfunktionen und Rundung für die Netzwerkausgabe. */
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Kreis-Rechteck-Überlappung */
function circleRect(x, y, r, w) {
  const cx = clamp(x, w.x, w.x + w.w);
  const cy = clamp(y, w.y, w.y + w.h);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy < r * r;
}

/** Anzahl verbundener menschlicher Spieler (Bots zählen nicht). */
function connectedHumans(game) {
  let n = 0;
  for (const t of game.tanks.values()) if (t.connected && t.kind !== 'bot') n++;
  return n;
}

module.exports = { connectedHumans, r1, r3, clamp, normalizeAngle, circleRect };
