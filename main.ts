// Fresh two-phase Rubik's cube solver written for rubiks-cube-solver-01-run-20261129.
// Strategy: Kociemba two-phase search. Phase 1 drives twist/flip/slice coordinates to the
// subgroup G1; phase 2 solves inside G1 with the 10 subgroup moves. Unlike a first-solution
// solver, this enumerates phase-1 depths from the heuristic bound upward, keeps the shortest
// complete solution found, and also solves the inverse cube, keeping whichever is shorter.
// All tables are generated at startup from the cubie move definitions; search budgets count
// nodes, never the clock, so two runs write identical bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cubie model ----------
// Corners: URF UFL ULB UBR DFR DLF DBL DRB. Edges: UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
const FACES = 'URFDLB';

function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function mul(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) & 1; }
  return { cp, co, ep, eo };
}
function invertCube(a) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[a.cp[i]] = i; co[a.cp[i]] = (3 - a.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[a.ep[i]] = i; eo[a.ep[i]] = a.eo[i]; }
  return { cp, co, ep, eo };
}
function isSolved(a) {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== i || a.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== i || a.eo[i] !== 0) return false;
  return true;
}

// 18 moves: index = face*3 + (power-1), power 1 = quarter CW, 2 = half, 3 = quarter CCW.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let c = solvedCube();
  for (let p = 1; p <= 3; p++) { c = mul(c, BASIC[f]); MOVES.push(c); }
}
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAME.push(FACES[f] + s);
// Phase-2 moves: U,U2,U', D,D2,D', R2,L2,F2,B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------- facelet string -> cubie ----------
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function fromFacelets(s) {
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    for (let k = 0; k < 3; k++) if (s[CF[i][k]] === 'U' || s[CF[i][k]] === 'D') { ori = k; break; }
    const cols = [s[CF[i][ori]], s[CF[i][(ori + 1) % 3]], s[CF[i][(ori + 2) % 3]]];
    let cub = -1;
    for (let j = 0; j < 8; j++) if (CC[j][0] === cols[0] && CC[j][1] === cols[1] && CC[j][2] === cols[2]) { cub = j; break; }
    if (cub < 0) return null;
    c.cp[i] = cub; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    let cub = -1;
    for (let j = 0; j < 12; j++) {
      if ((EC[j][0] === s[EF[i][0]] && EC[j][1] === s[EF[i][1]]) || (EC[j][1] === s[EF[i][0]] && EC[j][0] === s[EF[i][1]])) { cub = j; break; }
    }
    if (cub < 0) return null;
    c.ep[i] = cub; c.eo[i] = s[EF[i][0]] === EC[cub][0] ? 0 : 1;
  }
  return c;
}

// ---------- coordinates ----------
function getTwist(c) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function setTwist(c, t) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
function getFlip(c) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i]; return t; }
function setFlip(c, t) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = t & 1; s += c.eo[i]; t >>= 1; }
  c.eo[11] = s & 1;
}
const Cnk = [];
for (let n = 0; n <= 12; n++) { Cnk.push([]); for (let k = 0; k <= 12; k++) Cnk[n][k] = (k === 0 || k === n) ? 1 : (k > n ? 0 : Cnk[n - 1][k - 1] + Cnk[n - 1][k]); }
function getSlice(c) {
  // rank of the set of positions holding UD-slice edges (cubies 8..11)
  let idx = 0, k = 4;
  for (let i = 11; i >= 0; i--) {
    if (c.ep[i] >= 8) { idx += Cnk[i][k]; k--; }
  }
  return idx;
}
function setSlice(c, idx) {
  const sliceEdges = [8, 9, 10, 11], other = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0, oi = 0, k = 4;
  for (let i = 11; i >= 0; i--) {
    if (k > 0 && idx >= Cnk[i][k]) { idx -= Cnk[i][k]; c.ep[i] = sliceEdges[si++]; k--; }
    else c.ep[i] = other[oi++];
  }
}
function getPerm(arr, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let cnt = 0; for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) cnt++; idx = idx * (n - i) + cnt; }
  return idx;
}
function setPerm(arr, n, idx) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = 0; i < n; i++) {
    const f = fact[n - 1 - i];
    const pick = (idx / f) | 0; idx %= f;
    arr[i] = pool.splice(pick, 1)[0];
  }
}
const fact = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function getCornerPerm(c) { return getPerm(c.cp, 8); }
function getUDEdgePerm(c) { return getPerm(c.ep.slice(0, 8), 8); }
function getSlicePerm(c) {
  const a = c.ep.slice(8).map(x => x - 8);
  return getPerm(a, 4);
}

// ---------- move tables ----------
function buildMoveTable(size, get, set, moves) {
  const tab = new Int32Array(size * moves.length);
  const c = solvedCube();
  for (let v = 0; v < size; v++) {
    set(c, v);
    for (let mi = 0; mi < moves.length; mi++) tab[v * moves.length + mi] = get(mul(c, MOVES[moves[mi]]));
  }
  return tab;
}
const ALL18 = [...Array(18).keys()];
const SLICE_GOAL = 494; // getSlice(solvedCube()): slice edges home at positions 8..11
let twistMove, flipMove, sliceMove, cpMove, epMove, spMove;
let twistSlicePrune, flipSlicePrune, cpSpPrune, epSpPrune;

function buildPrune(sizeA, sizeB, moveA, moveB, moves, goalA, goalB) {
  const tab = new Int8Array(sizeA * sizeB).fill(-1);
  const queue = [goalA * sizeB + goalB];
  tab[queue[0]] = 0;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB, d = tab[cur] + 1;
    for (let mi = 0; mi < moves.length; mi++) {
      const na = moveA[a * moves.length + mi], nb = moveB[b * moves.length + mi];
      const n = na * sizeB + nb;
      if (tab[n] === -1) { tab[n] = d; queue.push(n); }
    }
  }
  return tab;
}

function initTables() {
  twistMove = buildMoveTable(2187, getTwist, (c, v) => setTwist(c, v), ALL18);
  flipMove = buildMoveTable(2048, getFlip, (c, v) => setFlip(c, v), ALL18);
  sliceMove = buildMoveTable(495, getSlice, (c, v) => setSlice(c, v), ALL18);
  cpMove = buildMoveTable(40320, getCornerPerm, (c, v) => setPerm(c.cp, 8, v), P2);
  epMove = buildMoveTable(40320, getUDEdgePerm, (c, v) => { const a = new Array(8); setPerm(a, 8, v); for (let i = 0; i < 8; i++) c.ep[i] = a[i]; }, P2);
  spMove = buildMoveTable(24, getSlicePerm, (c, v) => { const a = new Array(4); setPerm(a, 4, v); for (let i = 0; i < 4; i++) c.ep[8 + i] = a[i] + 8; }, P2);
  twistSlicePrune = buildPrune(2187, 495, twistMove, sliceMove, ALL18, 0, SLICE_GOAL);
  flipSlicePrune = buildPrune(2048, 495, flipMove, sliceMove, ALL18, 0, SLICE_GOAL);
  cpSpPrune = buildPrune(40320, 24, cpMove, spMove, P2, 0, 0);
  epSpPrune = buildPrune(40320, 24, epMove, spMove, P2, 0, 0);
}

// ---------- search ----------
const AXIS = [0, 1, 2, 0, 1, 2]; // face -> axis (U/D, R/L, F/B)
function p2Search(cp, ep, sp, depth, prevFace, path, budget) {
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === 0) return false;
  if (budget.n-- <= 0) return false;
  const h = Math.max(cpSpPrune[cp * 24 + sp], epSpPrune[ep * 24 + sp]);
  if (h > depth) return false;
  const order = [];
  for (let mi = 0; mi < 10; mi++) {
    const m = P2[mi], face = (m / 3) | 0;
    if (face === prevFace) continue;
    const ncp = cpMove[cp * 10 + mi], nep = epMove[ep * 10 + mi], nsp = spMove[sp * 10 + mi];
    order.push([Math.max(cpSpPrune[ncp * 24 + nsp], epSpPrune[nep * 24 + nsp]), mi, ncp, nep, nsp]);
  }
  order.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [, mi, ncp, nep, nsp] of order) {
    const m = P2[mi], face = (m / 3) | 0;
    path.push(m);
    if (p2Search(ncp, nep, nsp, depth - 1, face, path, budget)) return true;
    path.pop();
    if (budget.n <= 0) return false;
  }
  return false;
}

function solveCube(start, nodeBudget) {
  if (isSolved(start)) return [];
  const budget = { n: nodeBudget };
  let best = null;
  const tw0 = getTwist(start), fl0 = getFlip(start), sl0 = getSlice(start);
  const h1 = Math.max(twistSlicePrune[tw0 * 495 + sl0], flipSlicePrune[fl0 * 495 + sl0]);
  const p1path = [];
  // iterative deepening on phase-1 depth; phase 2 gets whatever room the incumbent leaves
  function dfs1(tw, fl, sl, depth, maxDepth, prevFace, cube) {
    if (budget.n-- <= 0) return;
    if (tw === 0 && fl === 0 && sl === SLICE_GOAL) {
      const room = (best ? best.length : 24) - depth;
      if (room < 0) return;
      const cp = getCornerPerm(cube), ep = getUDEdgePerm(cube), sp = getSlicePerm(cube);
      const h2 = Math.max(cpSpPrune[cp * 24 + sp], epSpPrune[ep * 24 + sp]);
      for (let d2 = h2; d2 <= room; d2++) {
        const p2path = [];
        if (p2Search(cp, ep, sp, d2, -1, p2path, budget)) {
          const total = p1path.concat(p2path);
          if (!best || total.length < best.length) best = total;
          return;
        }
        if (budget.n <= 0) return;
      }
      return;
    }
    if (depth >= maxDepth) return;
    const h = Math.max(twistSlicePrune[tw * 495 + sl], flipSlicePrune[fl * 495 + sl]);
    if (depth + h > maxDepth) return;
    if (best && depth + h >= best.length) return;
    const order = [];
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && AXIS[face] === AXIS[prevFace] && face < prevFace) continue;
      const ntw = twistMove[tw * 18 + m], nfl = flipMove[fl * 18 + m], nsl = sliceMove[sl * 18 + m];
      order.push([Math.max(twistSlicePrune[ntw * 495 + nsl], flipSlicePrune[nfl * 495 + nsl]), m, ntw, nfl, nsl]);
    }
    order.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, m, ntw, nfl, nsl] of order) {
      const face = (m / 3) | 0;
      p1path.push(m);
      dfs1(ntw, nfl, nsl, depth + 1, maxDepth, face, mul(cube, MOVES[m]));
      p1path.pop();
      if (budget.n <= 0) return;
    }
  }
  for (let maxD = h1; maxD <= 12; maxD++) {
    if (best && maxD >= best.length) break;
    dfs1(tw0, fl0, sl0, 0, maxD, -1, start);
    if (budget.n <= 0) break;
  }
  return best;
}

function invertSolution(moves) {
  return moves.slice().reverse().map(m => {
    const face = (m / 3) | 0, p = m % 3;
    return face * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  });
}

function solveOne(cube) {
  const direct = solveCube(cube, 5000000);
  const inv = solveCube(invertCube(cube), 5000000);
  const invSol = inv ? invertSolution(inv) : null;
  let sol = direct;
  if (invSol && (!sol || invSol.length < sol.length)) sol = invSol;
  if (!sol) return [];
  // verify by replay; if anything is off, fall back to the direct search result alone
  let c = cube;
  for (const m of sol) c = mul(c, MOVES[m]);
  if (!isSolved(c)) {
    let c2 = cube;
    for (const m of direct ?? []) c2 = mul(c2, MOVES[m]);
    return isSolved(c2) ? direct : [];
  }
  return sol;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveOne(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(m => MOVE_NAME[m]).join(' ') + '\n');
}
