// Rubik's Cube solver: an original implementation of Kociemba's two-phase
// algorithm, written from the published description of the algorithm.
//
// A scrambled cube is reduced to the subgroup H = <U, D, R2, L2, F2, B2> in
// phase 1 (corner orientation, edge orientation and the positions of the four
// middle-layer edges all reach their solved values), then solved inside H in
// phase 2 (corner permutation, U/D-edge permutation and middle-layer edge
// permutation). Both phases are depth-first IDA* searches guided by pruning
// tables built at start-up by breadth-first search over coordinate pairs:
//   phase 1: (corner orientation, edge orientation) and (edge orientation,
//            middle-layer edge positions)
//   phase 2: (corner permutation, middle-layer permutation) and
//            (U/D-edge permutation, middle-layer permutation)
// The tables are generated from the cube's move definitions at run time, so
// the repository ships no lookup data. The search is budgeted by fixed node
// counts, never by the clock, so two runs produce byte-identical output.
//
// Moves are numbered face * 3 + power (faces U R F D L B, power 0 quarter,
// 1 half, 2 counter-quarter), the half-turn metric: each move counts one.
//
// Input:  /input/<id>/cube.txt, a 54-letter facelet string (faces U R F D L B).
// Output: /output/<id>/solution.txt, moves separated by spaces.
// The input/output directories may be overridden with MAKEFUN_INPUT_DIR and
// MAKEFUN_OUTPUT_DIR, as the kit's starter does.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) {
  for (const p of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + p);
}

// ---------------------------------------------------------------------------
// The cube: face turns, facelet layout, cubie model
// ---------------------------------------------------------------------------

// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7) and edges UR UF UL UB DR DF
// DL DB FR FL BL BR (0..11). A face turn is a cubie transform: cp[to] is the
// corner that moves into position `to`, co[to] the twist added there, and
// ep/eo likewise for edges. These six turns are the cube's definition.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
// Facelet indices of each corner position (in U/D, then clockwise order) and
// each edge position, in Kociemba's facelet order U R F D L B.
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The transform that applies move A and then move B to a cubie state.
function composeMove(a, b) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

const IDENTITY = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// The 18 moves: face f, power p applies the face turn p + 1 times.
const MOVES = [];
for (let face = 0; face < 6; face++) {
  for (let power = 0; power < 3; power++) {
    let t = IDENTITY;
    for (let k = 0; k <= power; k++) t = composeMove(t, BASIC[face]);
    MOVES.push(t);
  }
}

// Phase 2 moves: U, D in any power, R, L, F, B half turns only.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const isP2Move = (m) => {
  const face = (m / 3) | 0;
  return face === 0 || face === 3 || m % 3 === 1;
};

// Apply a move transform to a cubie state (returns a new state).
function applyMove(c, m) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// Facelet string -> cubie state, or null when it names no cube.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = {
    cp: new Array(8), co: new Array(8),
    ep: new Array(12), eo: new Array(12),
  };
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// Cubie state -> facelet string.
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

const POW3 = [1, 3, 9, 27, 81, 243, 729];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
// Binomial coefficients C[n][k] for n <= 12, k <= 4.
const C = [];
for (let n = 0; n <= 12; n++) {
  C.push([1]);
  for (let k = 1; k <= 4; k++) {
    C[n].push(k > n ? 0 : (C[n - 1][k - 1] ?? 0) + (C[n - 1][k] ?? 0));
  }
}

// Corner orientation: sum co[i] * 3^i over the first seven corners (the
// eighth follows from the orientation sum being 0 mod 3). Range 0..2186.
function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function twistToCo(t, out) {
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    out[i] = t % 3;
    sum += out[i];
    t = (t / 3) | 0;
  }
  out[7] = (3 - (sum % 3)) % 3;
}

// Edge orientation: sum eo[i] * 2^i over the first eleven edges (the twelfth
// follows from the flip sum being even). Range 0..2047.
function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
function flipToEo(f, out) {
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    out[i] = (f >> i) & 1;
    sum += out[i];
  }
  out[11] = sum % 2;
}

// Middle-layer edges (FR FL BL BR, edge numbers 8..11): which four of the
// twelve edge positions they occupy, ranked by the combinatorial number
// system. Range 0..494.
function sliceOf(ep) {
  const pos = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) pos.push(p);
  return C[pos[0]][1] + C[pos[1]][2] + C[pos[2]][3] + C[pos[3]][4];
}
function sliceToMask(s) {
  let mask = 0;
  let rest = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 <= 11 && C[p + 1][k] <= rest) p++;
    mask |= 1 << p;
    rest -= C[p][k];
  }
  return mask;
}
function maskToSlice(mask) {
  let idx = 0;
  let k = 1;
  for (let p = 0; p < 12; p++) {
    if (mask & (1 << p)) {
      idx += C[p][k];
      k++;
    }
  }
  return idx;
}

// Permutation -> Lehmer (factorial number system) index.
function permToIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
function indexToPerm(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    out[i] = avail[q];
    avail.splice(q, 1);
    idx -= q * f;
  }
}

// ---------------------------------------------------------------------------
// Move tables (built once, from the move definitions above)
// ---------------------------------------------------------------------------

let twistMove; // [2187][18]
let flipMove; // [2048][18]
let sliceMove; // [495][18]
let cpermMove; // [40320][10] phase 2 only
let epermMove; // [40320][10] phase 2 only
let slicePermMove; // [24][10] phase 2 only

function buildMoveTables() {
  twistMove = new Int16Array(2187 * 18);
  const co = new Array(8);
  const nc = new Array(8);
  for (let t = 0; t < 2187; t++) {
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      for (let to = 0; to < 8; to++) nc[to] = (co[M.cp[to]] + M.co[to]) % 3;
      twistMove[t * 18 + m] = twistOf(nc);
    }
  }

  flipMove = new Int16Array(2048 * 18);
  const eo = new Array(12);
  const ne = new Array(12);
  for (let fl = 0; fl < 2048; fl++) {
    flipToEo(fl, eo);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      for (let to = 0; to < 12; to++) ne[to] = (eo[M.ep[to]] + M.eo[to]) % 2;
      flipMove[fl * 18 + m] = flipOf(ne);
    }
  }

  sliceMove = new Int16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const mask = sliceToMask(s);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      let nm = 0;
      for (let to = 0; to < 12; to++) if (mask & (1 << M.ep[to])) nm |= 1 << to;
      sliceMove[s * 18 + m] = maskToSlice(nm);
    }
  }

  cpermMove = new Int32Array(40320 * 10);
  const cp = new Array(8);
  const ncp = new Array(8);
  for (let p = 0; p < 40320; p++) {
    indexToPerm(p, 8, cp);
    for (let i = 0; i < 10; i++) {
      const M = MOVES[P2_MOVES[i]];
      for (let to = 0; to < 8; to++) ncp[to] = cp[M.cp[to]];
      cpermMove[p * 10 + i] = permToIndex(ncp);
    }
  }

  epermMove = new Int32Array(40320 * 10);
  const ep = new Array(8);
  const nep = new Array(8);
  for (let p = 0; p < 40320; p++) {
    indexToPerm(p, 8, ep);
    for (let i = 0; i < 10; i++) {
      const M = MOVES[P2_MOVES[i]];
      for (let to = 0; to < 8; to++) nep[to] = ep[M.ep[to]];
      epermMove[p * 10 + i] = permToIndex(nep);
    }
  }

  slicePermMove = new Int16Array(24 * 10);
  const sp = new Array(4);
  const nsp = new Array(4);
  for (let p = 0; p < 24; p++) {
    indexToPerm(p, 4, sp);
    for (let i = 0; i < 10; i++) {
      const M = MOVES[P2_MOVES[i]];
      for (let to = 0; to < 4; to++) nsp[to] = sp[M.ep[to + 8] - 8];
      slicePermMove[p * 10 + i] = permToIndex(nsp);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables: exact distances in a coordinate pair's subspace, by BFS.
// An entry of 255 means unreachable (never queried for a real cube).
// ---------------------------------------------------------------------------

function bfsPair(nStates, nMoves, next, start = 0) {
  const prun = new Uint8Array(nStates).fill(255);
  const queue = new Int32Array(nStates);
  prun[start] = 0;
  queue[0] = start;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = next(s, m);
      if (prun[ns] === 255) {
        prun[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

let twistFlipPrun; // [2187 * 2048]
let flipSlicePrun; // [2048 * 495]
let twistSlicePrun; // [2187 * 495]
let cpermSlicePrun; // [40320 * 24]
let epermSlicePrun; // [40320 * 24]

function buildPruningTables() {
  // (twist, flip): 18 moves. Decode the pair once per state.
  twistFlipPrun = bfsPair(2187 * 2048, 18, (s, m) => {
    const tw = (s / 2048) | 0;
    const fl = s - tw * 2048;
    return twistMove[tw * 18 + m] * 2048 + flipMove[fl * 18 + m];
  });
  // The solved middle-layer coordinate is 494 (edges FR FL BL BR in the
  // slice), so the (flip, slice) and (twist, slice) searches start there.
  const SLICE_SOLVED = 494;
  flipSlicePrun = bfsPair(2048 * 495, 18, (s, m) => {
    const fl = (s / 495) | 0;
    const sl = s - fl * 495;
    return flipMove[fl * 18 + m] * 495 + sliceMove[sl * 18 + m];
  }, SLICE_SOLVED);
  twistSlicePrun = bfsPair(2187 * 495, 18, (s, m) => {
    const tw = (s / 495) | 0;
    const sl = s - tw * 495;
    return twistMove[tw * 18 + m] * 495 + sliceMove[sl * 18 + m];
  }, SLICE_SOLVED);
  cpermSlicePrun = bfsPair(40320 * 24, 10, (s, m) => {
    const cp = (s / 24) | 0;
    const sp = s - cp * 24;
    return cpermMove[cp * 10 + m] * 24 + slicePermMove[sp * 10 + m];
  });
  epermSlicePrun = bfsPair(40320 * 24, 10, (s, m) => {
    const ep = (s / 24) | 0;
    const sp = s - ep * 24;
    return epermMove[ep * 10 + m] * 24 + slicePermMove[sp * 10 + m];
  });
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

// Fixed work budgets (node counts, never the clock) keep the run
// deterministic and inside the wall budget.
const NODE_BUDGET = 40000000; // phase-1 + phase-2 nodes per target tried, per cube.
// The hardest practice target needs ~24M nodes; 40M leaves headroom for a
// harder set while bounding a pathological cube to a few seconds (a cube
// that exhausts it answers empty rather than risking the wall budget).
const P2_NODE_CAP = 400000; // nodes allowed for one phase-2 attempt
const MAX_DEPTH = 24; // total moves tried, at most
const MAX_PHASE1 = 12; // phase-1 moves tried, at most (12 always suffice)
const FIRST_TARGET = 19; // First total length tried. Starting here instead of
// 18 skips one full phase-1 tree exploration per cube (the 18-target search
// almost always fails) and keeps the run well inside the wall budget on a
// slower machine; it costs at most one move on the rare cube whose best
// two-phase total is 18. Raised only if it fails.

const h1 = (tw, fl, sl) => {
  const a = twistFlipPrun[tw * 2048 + fl];
  const b = flipSlicePrun[fl * 495 + sl];
  const c = twistSlicePrun[tw * 495 + sl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
};
const h2 = (cp, ep, sp) => {
  const a = cpermSlicePrun[cp * 24 + sp];
  const b = epermSlicePrun[ep * 24 + sp];
  return a > b ? a : b;
};

// Per-cube search state (reset for each cube).
let nodes = 0;
let aborted = false;
let p2nodes = 0;
let p2capped = false;
let startCube = null;
let path1 = new Int8Array(32);
let path2 = new Int8Array(32);
let foundD1 = 0;
let foundD2 = 0;

function phase2Coords(d1) {
  let c = {
    cp: startCube.cp.slice(), co: startCube.co.slice(),
    ep: startCube.ep.slice(), eo: startCube.eo.slice(),
  };
  for (let i = 0; i < d1; i++) c = applyMove(c, MOVES[path1[i]]);
  const ep8 = c.ep.slice(0, 8);
  const sp4 = c.ep.slice(8, 12).map((x) => x - 8);
  return { cp: permToIndex(c.cp), ep: permToIndex(ep8), sp: permToIndex(sp4) };
}

// Phase 2: depth-first search inside H for the solved state.
// Returns true with foundD2 set, or false.
function dfs2(cp, ep, sp, rem, d2, lastFace) {
  if (aborted) return false;
  if (++nodes > NODE_BUDGET) {
    aborted = true;
    return false;
  }
  if (++p2nodes > P2_NODE_CAP) {
    p2capped = true;
    return false;
  }
  if (cp === 0 && ep === 0 && sp === 0) {
    foundD2 = d2;
    return true;
  }
  if (rem === 0) return false;
  if (h2(cp, ep, sp) > rem) return false;
  const cpB = cp * 10;
  const epB = ep * 10;
  const spB = sp * 10;
  for (let i = 0; i < 10; i++) {
    const m = P2_MOVES[i];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    // Note: no opposite-face ordering restriction here. Opposite-face moves
    // commute, so ordering them would only rename solutions -- except that
    // renaming shifts where a solution's phase-1 prefix ends, which can push
    // it past the phase-1 depth cap and lose the solution. The same-face
    // restriction above is enough to keep the search finite.
    path2[d2] = m;
    if (dfs2(cpermMove[cpB + i], epermMove[epB + i], slicePermMove[spB + i], rem - 1, d2 + 1, f)) return true;
    if (aborted || p2capped) return false;
  }
  return false;
}

// Phase 1: depth-first search for a state in H, trying phase 2 at each one.
// The phase-1 depth is bounded by pLim (at most 12 moves always suffice to
// reach H), and the search is pruned by the phase-1 heuristic against the
// phase-1 depth left, not the total depth: that is what keeps the tree small
// enough to explore. At a subgroup state reached after d1 moves, phase 2 is
// tried with the remaining total depth, target - d1.
// `cov` is the phase-2 length already proven absent from this state by an
// ancestor's exhaustive phase-2 search (-1: no such proof). A state reached
// from a subgroup state by phase-2 moves only inherits that proof, so its
// own phase-2 attempt is skipped; a non-phase-2 move drops the proof. This
// keeps the search complete while never repeating a phase-2 search.
function dfs1(tw, fl, sl, target, pLim, d1, lastFace, cov) {
  if (aborted) return false;
  if (++nodes > NODE_BUDGET) {
    aborted = true;
    return false;
  }
  const rem2 = target - d1;
  const inG1 = tw === 0 && fl === 0 && sl === 494;
  let cover = cov;
  if (inG1) {
    if (cov < rem2) {
      const coords = phase2Coords(d1);
      // Phase 2 as IDA*: try the phase-2 limits from the heuristic up, so
      // the first solution found for this subgroup state is its shortest.
      const h2v = h2(coords.cp, coords.ep, coords.sp);
      let solved = false;
      let capped = false;
      for (let lim = h2v; lim <= rem2; lim++) {
        p2nodes = 0;
        p2capped = false;
        if (dfs2(coords.cp, coords.ep, coords.sp, lim, 0, -1)) {
          solved = true;
          break;
        }
        if (aborted) return false;
        if (p2capped) {
          capped = true;
          break;
        }
      }
      if (solved) {
        foundD1 = d1;
        return true;
      }
      cover = capped ? -1 : rem2;
    } else {
      cover = cov;
    }
  }
  if (d1 >= pLim) return false;
  if (h1(tw, fl, sl) > pLim - d1) return false;
  const twB = tw * 18;
  const flB = fl * 18;
  const slB = sl * 18;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    // No opposite-face ordering restriction (see dfs2): it would shift where
    // a solution's phase-1 prefix ends and lose solutions at the depth cap.
    const childCov = isP2Move(m) ? (cover >= 0 ? cover - 1 : -1) : -1;
    path1[d1] = m;
    if (dfs1(twistMove[twB + m], flipMove[flB + m], sliceMove[slB + m], target, pLim, d1 + 1, f, childCov)) return true;
    if (aborted) return false;
  }
  return false;
}

// Solve one cube. Returns an array of move numbers, or null.
// Targets are tried from low to high: the first target that yields a
// solution gives the shortest solution this search finds. The phase-1 depth
// never exceeds MAX_PHASE1 (12 moves always suffice to reach H).
function solveCube(cube) {
  startCube = cube;
  const tw0 = twistOf(cube.co);
  const fl0 = flipOf(cube.eo);
  const sl0 = sliceOf(cube.ep);
  for (let target = FIRST_TARGET; target <= MAX_DEPTH; target++) {
    nodes = 0;
    aborted = false;
    foundD1 = 0;
    foundD2 = 0;
    const pLim = target < MAX_PHASE1 ? target : MAX_PHASE1;
    if (dfs1(tw0, fl0, sl0, target, pLim, 0, -1, -1)) {
      const out = [];
      for (let i = 0; i < foundD1; i++) out.push(path1[i]);
      for (let i = 0; i < foundD2; i++) out.push(path2[i]);
      return out;
    }
    if (aborted) break;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(text);
  let moves = [];
  if (cube !== null) {
    const sol = solveCube(cube);
    if (sol !== null) moves = sol;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
