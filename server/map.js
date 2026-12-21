/**
 * Zufällige, spiegelsymmetrische Arena.
 *
 * Vorgehen:
 *  1. Hindernis-Bausteine werden nur im linken oberen Viertel platziert.
 *  2. Das Viertel wird horizontal und vertikal gespiegelt (4-fach symmetrisch = fair).
 *  3. Startpunkte und ihre Umgebung bleiben frei.
 *  4. Flood-Fill prüft, ob alle freien Felder erreichbar sind – sonst neu erzeugen.
 */
const C = require('./constants');

// Bausteine als Liste von [dx, dy]-Zellen
const SHAPES = [
  [[0, 0]],
  [[0, 0], [1, 0]],
  [[0, 0], [0, 1]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [2, 0], [3, 0]],
  [[0, 0], [0, 1], [0, 2], [0, 3]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [0, 1]],
  [[0, 0], [1, 0], [1, 1]],
  [[0, 0], [0, 1], [1, 1]],
  [[1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [2, 0], [1, 1]],
];

/** 8 Startpunkte (4-fach symmetrisch). Linke Hälfte zuerst, dann rechte. */
const SPAWNS = [
  { x: 100, y: 100 }, { x: 100, y: 800 }, { x: 100, y: 450 }, { x: 450, y: 450 },
  { x: 1500, y: 100 }, { x: 1500, y: 800 }, { x: 1500, y: 450 }, { x: 1150, y: 450 },
];
const SPAWN_CLEAR_RADIUS = 115;

function cellCenter(cx, cy) {
  return { x: cx * C.CELL + C.CELL / 2, y: cy * C.CELL + C.CELL / 2 };
}

/** Zellen, die wegen der Startpunkte frei bleiben müssen. */
function protectedGrid() {
  const prot = [];
  for (let y = 0; y < C.ROWS; y++) {
    prot.push(new Array(C.COLS).fill(false));
    for (let x = 0; x < C.COLS; x++) {
      const c = cellCenter(x, y);
      prot[y][x] = SPAWNS.some((s) => Math.hypot(s.x - c.x, s.y - c.y) < SPAWN_CLEAR_RADIUS);
    }
  }
  return prot;
}

/** Prüft per Flood-Fill (4er-Nachbarschaft), ob alle freien Zellen verbunden sind. */
function isFullyConnected(grid) {
  let total = 0;
  let start = null;
  for (let y = 0; y < C.ROWS; y++) {
    for (let x = 0; x < C.COLS; x++) {
      if (!grid[y][x]) {
        total++;
        if (!start) start = [x, y];
      }
    }
  }
  if (!start) return false;
  const seen = grid.map((row) => row.map(() => false));
  const stack = [start];
  seen[start[1]][start[0]] = true;
  let reached = 0;
  while (stack.length) {
    const [x, y] = stack.pop();
    reached++;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= C.COLS || ny >= C.ROWS) continue;
      if (grid[ny][nx] || seen[ny][nx]) continue;
      seen[ny][nx] = true;
      stack.push([nx, ny]);
    }
  }
  return reached === total;
}

/** Fasst Wandzellen zu möglichst großen Rechtecken zusammen (für die Kollision). */
function mergeRects(grid) {
  const used = grid.map((row) => row.map(() => false));
  const rects = [];
  for (let y = 0; y < C.ROWS; y++) {
    for (let x = 0; x < C.COLS; x++) {
      if (!grid[y][x] || used[y][x]) continue;
      let w = 1;
      while (x + w < C.COLS && grid[y][x + w] && !used[y][x + w]) w++;
      let h = 1;
      outer: while (y + h < C.ROWS) {
        for (let i = 0; i < w; i++) {
          if (!grid[y + h][x + i] || used[y + h][x + i]) break outer;
        }
        h++;
      }
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) used[yy][xx] = true;
      rects.push({ x: x * C.CELL, y: y * C.CELL, w: w * C.CELL, h: h * C.CELL });
    }
  }
  return rects;
}

const MAP_STYLES = ['standard', 'open', 'dense'];

/** Versucht einmal, eine Karte zu bauen. `density` 1 = Standard, 2 = doppelt so viele Hindernisse. */
function buildGrid(rng, prot, density = 1) {
  const grid = [];
  for (let y = 0; y < C.ROWS; y++) grid.push(new Array(C.COLS).fill(0));
  const halfC = C.COLS / 2; // 16
  const halfR = C.ROWS / 2; // 9
  const target = (22 + Math.floor(rng() * 12)) * density; // belegte Zellen im Viertel
  let filled = 0;

  for (let tries = 0; tries < 400 * density && filled < target; tries++) {
    const shape = SHAPES[Math.floor(rng() * SHAPES.length)];
    const ox = Math.floor(rng() * halfC);
    const oy = Math.floor(rng() * halfR);
    const cells = shape.map(([dx, dy]) => [ox + dx, oy + dy]);
    // Muss komplett im Viertel liegen und darf keine Startzone berühren
    if (cells.some(([x, y]) => x >= halfC || y >= halfR || prot[y][x])) continue;
    // Mindestens eine Zelle Abstand zu bestehenden Hindernissen (offene Gänge)
    const own = new Set(cells.map(([x, y]) => x + ',' + y));
    let blocked = false;
    for (const [x, y] of cells) {
      for (let dy = -1; dy <= 1 && !blocked; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= halfC || ny >= halfR) continue;
          if (grid[ny][nx] && !own.has(nx + ',' + ny)) { blocked = true; break; }
        }
      }
      if (blocked) break;
    }
    if (blocked) continue;
    for (const [x, y] of cells) grid[y][x] = 1;
    filled += cells.length;
  }

  // Spiegeln: links/rechts und oben/unten
  for (let y = 0; y < halfR; y++) {
    for (let x = 0; x < halfC; x++) {
      if (!grid[y][x]) continue;
      grid[y][C.COLS - 1 - x] = 1;
      grid[C.ROWS - 1 - y][x] = 1;
      grid[C.ROWS - 1 - y][C.COLS - 1 - x] = 1;
    }
  }
  return grid;
}

function emptyGrid() {
  const grid = [];
  for (let y = 0; y < C.ROWS; y++) grid.push(new Array(C.COLS).fill(0));
  return grid;
}

/**
 * Erzeugt eine neue Karte.
 * @param {{style?: 'standard'|'open'|'dense'}} [opts] open = keine inneren Hindernisse, dense = doppelt so viele
 * @returns {{grid:number[][], walls:{x,y,w,h}[], spawns:{x,y}[], freeCells:{x,y}[], attempts:number}}
 */
function generateMap(rng = Math.random, { style = 'standard' } = {}) {
  if (!MAP_STYLES.includes(style)) throw new Error(`unknown map style: ${style}`);
  const prot = protectedGrid();
  // dense: scheitert die doppelte Dichte, wird mit Standarddichte weitergebaut und `fallback: 'standard'` gesetzt
  const densities = style === 'dense' ? [2, 1] : [1];
  for (const density of densities) {
    for (let attempt = 1; attempt <= 500; attempt++) {
      const grid = style === 'open' ? emptyGrid() : buildGrid(rng, prot, density);
      if (!isFullyConnected(grid)) continue;
      const freeCells = [];
      for (let y = 0; y < C.ROWS; y++) {
        for (let x = 0; x < C.COLS; x++) if (!grid[y][x]) freeCells.push(cellCenter(x, y));
      }
      const map = { grid, walls: mergeRects(grid), spawns: SPAWNS.map((s) => ({ ...s })), freeCells, attempts: attempt };
      if (style === 'dense' && density === 1) map.fallback = 'standard';
      return map;
    }
  }
  // Notfall (praktisch unerreichbar): leere Arena
  const grid = [];
  for (let y = 0; y < C.ROWS; y++) grid.push(new Array(C.COLS).fill(0));
  const freeCells = [];
  for (let y = 0; y < C.ROWS; y++) for (let x = 0; x < C.COLS; x++) freeCells.push(cellCenter(x, y));
  return { grid, walls: [], spawns: SPAWNS.map((s) => ({ ...s })), freeCells, attempts: -1 };
}

module.exports = { generateMap, MAP_STYLES, mergeRects, isFullyConnected, SPAWNS, SPAWN_CLEAR_RADIUS };
