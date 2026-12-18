/** A*-Wegsuche auf dem Hindernisraster (4er-Nachbarschaft). */
const C = require('../constants');

const key = (x, y) => y * C.COLS + x;

function free(grid, x, y) {
  return x >= 0 && y >= 0 && x < C.COLS && y < C.ROWS && !grid[y][x];
}

/**
 * @returns {Array<{x:number,y:number}>|null} Zellmitten von der Startzelle (inklusive)
 * bis zur Zielzelle (inklusive), oder null wenn kein Weg existiert.
 */
function findPath(grid, from, to) {
  const sx = Math.floor(from.x / C.CELL);
  const sy = Math.floor(from.y / C.CELL);
  const gx = Math.floor(to.x / C.CELL);
  const gy = Math.floor(to.y / C.CELL);
  if (!free(grid, sx, sy) || !free(grid, gx, gy)) return null;

  const h = (x, y) => Math.abs(x - gx) + Math.abs(y - gy);
  const g = new Map([[key(sx, sy), 0]]);
  const parent = new Map();
  const closed = new Set();
  const open = [{ x: sx, y: sy, f: h(sx, sy) }];

  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    const ck = key(cur.x, cur.y);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (cur.x === gx && cur.y === gy) {
      const path = [];
      for (let k = ck; k !== undefined; k = parent.get(k)) {
        path.push({ x: (k % C.COLS) * C.CELL + C.CELL / 2, y: Math.floor(k / C.COLS) * C.CELL + C.CELL / 2 });
      }
      return path.reverse();
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!free(grid, nx, ny)) continue;
      const nk = key(nx, ny);
      const ng = g.get(ck) + 1;
      if (closed.has(nk) || (g.has(nk) && g.get(nk) <= ng)) continue;
      g.set(nk, ng);
      parent.set(nk, ck);
      open.push({ x: nx, y: ny, f: ng + h(nx, ny) });
    }
  }
  return null;
}

module.exports = { findPath };
