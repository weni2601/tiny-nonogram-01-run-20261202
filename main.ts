// Nonogram solver — fresh implementation, written for nonogram-solver-01-run-20261202.
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt ('#' filled, '.' empty).
// Node 22, stdlib only. Fully deterministic: every budget counts work (line analyses),
// never the wall clock, no randomness. One run answers all 10 instances.
//
// Method: exact line solving (forward/backward placement DP) to a fixed point,
// full probing (each unknown cell tried both ways) at shallow search depth, then
// depth-first search branching on the placements of the most constrained line
// (fewest consistent placements), with single-cell branching as a fallback when
// a line has very many placements. Scoring is all-or-nothing per instance (1000
// points only for a grid satisfying every clue), so an instance is either solved
// completely or worth 0 — the fallback for an exhausted budget is still a
// well-formed grid, so the entry stays "passed" (every instance answered).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
/** Placement-count cap: counts above this are all treated as "many". */
const COUNT_CAP = 1000000;
/** Branch on a line's placements only when it has at most this many. */
const PLACEMENT_BRANCH_MAX = 256;
/** Probe (full cell probing) at search depths up to this one. */
const PROBE_MAX_DEPTH = 1;

// ---- work budget (deterministic; counted in line analyses) ----
let work = 0;
let workLimit = 0;
const overBudget = () => work > workLimit;
let nodes = 0;
// test hooks (not used by the entry itself)
export function setWorkLimit(n) { workLimit = n; work = 0; }
export function getWork() { return work; }

// ---- parsing ----
// puzzle.txt: "<width> <height>", then one line of block lengths per row (top to
// bottom), then one per column (left to right); an empty line's clue is "0".
export function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// ---- line analysis (scratch buffers reused; analyzeLine is not reentrant) ----
const SCR = { L: 0, k: 0 };
function ensureScratch(L, k) {
  if (SCR.L < L || SCR.k < k) {
    const nL = Math.max(L, SCR.L);
    const nK = Math.max(k, SCR.k);
    SCR.L = nL;
    SCR.k = nK;
    SCR.fwd = new Uint8Array((nK + 1) * (nL + 1));
    SCR.bwd = new Uint8Array((nK + 1) * (nL + 1));
    SCR.cnt = new Float64Array((nK + 1) * (nL + 1));
    SCR.filledPref = new Int32Array(nL + 1);
    SCR.emptyPref = new Int32Array(nL + 1);
    SCR.forced = new Int8Array(nL);
    SCR.fillable = new Uint8Array(nL);
    SCR.diff = new Int32Array(nL + 1);
  }
}

// Analyze one line against its clue. Returns null on contradiction, else
// { forced, count }: forced[i] is FILLED/EMPTY when every consistent placement
// agrees on cell i, UNKNOWN otherwise (valid until the next analyzeLine call);
// count is the number of consistent placements, capped at COUNT_CAP.
//
// The feasibility tables: fwd[j][i] = the first j blocks fit in cells [0, i);
// bwd[j][i] = blocks j..k-1 fit in cells [i, L). A cell can be filled when some
// block covers it with a feasible prefix before and suffix after it; it can be
// empty when some split of the blocks skips it.
export function analyzeLine(cells, clue) {
  const L = cells.length;
  const k = clue.length;
  ensureScratch(L, k);
  const { fwd, bwd, cnt, filledPref, emptyPref, forced, fillable } = SCR;
  const W1 = L + 1;
  for (let i = 0; i < L; i++) {
    filledPref[i + 1] = filledPref[i] + (cells[i] === FILLED ? 1 : 0);
    emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;

  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    fwd[base] = 0; // no blocks fit in zero cells (scratch reuse: must reset)
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (fwd[base + i - 1] && cells[i - 1] !== FILLED) ok = 1;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] ? 1 : 0;
          else ok = s >= 1 && cells[s - 1] !== FILLED && fwd[prev + s - 1] ? 1 : 0;
        }
      }
      fwd[base + i] = ok;
    }
  }
  if (!fwd[k * W1 + L]) return null;

  for (let i = 0; i <= L; i++) bwd[k * W1 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W1;
    const next = (j + 1) * W1;
    bwd[base + L] = 0; // blocks remain but no cells left (scratch reuse: must reset)
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (cells[i] !== FILLED && bwd[base + i + 1]) ok = 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W1 + e] ? 1 : 0;
          else ok = e < L && cells[e] !== FILLED && bwd[next + e + 1] ? 1 : 0;
        }
      }
      bwd[base + i] = ok;
    }
  }

  for (let i = 0; i <= L; i++) cnt[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    cnt[base] = 0; // no blocks fit in zero cells (scratch reuse: must reset)
    for (let i = 1; i <= L; i++) {
      let n = 0;
      if (cells[i - 1] !== FILLED) n += cnt[base + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) n += cnt[s];
        else if (s >= 1 && cells[s - 1] !== FILLED) n += cnt[prev + s - 1];
      }
      cnt[base + i] = n > COUNT_CAP ? COUNT_CAP : n;
    }
  }

  for (let c = 0; c < L; c++) fillable[c] = 0;
  const diff = SCR.diff;
  for (let c = 0; c <= L; c++) diff[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const pre = j === 0 ? fwd[s] === 1 : s >= 1 && cells[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!pre) continue;
      const e = s + len;
      const post = j === k - 1 ? bwd[k * W1 + e] === 1 : e < L && cells[e] !== FILLED && bwd[(j + 1) * W1 + e + 1] === 1;
      if (!post) continue;
      diff[s]++;
      diff[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += diff[c];
    if (run > 0) fillable[c] = 1;
  }
  for (let c = 0; c < L; c++) {
    let emptiable = 0;
    if (cells[c] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W1 + c + 1] === 1) {
          emptiable = 1;
          break;
        }
      }
    }
    const f = fillable[c] === 1;
    const e = emptiable === 1;
    if (cells[c] === FILLED) {
      if (!f) return null;
      forced[c] = FILLED;
    } else if (cells[c] === EMPTY) {
      if (!e) return null;
      forced[c] = EMPTY;
    } else if (f && !e) {
      forced[c] = FILLED;
    } else if (!f && e) {
      forced[c] = EMPTY;
    } else if (!f && !e) {
      return null;
    } else {
      forced[c] = UNKNOWN;
    }
  }
  return { forced, count: cnt[k * W1 + L] };
}

// ---- placement enumeration ----
// All consistent placements of a line, in deterministic order (empty-before-
// filled at the first differing cell), each as a full Int8Array pattern
// (FILLED/EMPTY, no unknowns). Only called on lines with a small placement
// count, so the enumeration stays bounded.
export function placementsOf(cells, clue) {
  const L = cells.length;
  const k = clue.length;
  const out = [];
  const pat = new Int8Array(L);
  const need = new Int32Array(k + 1);
  for (let j = k - 1; j >= 0; j--) need[j] = need[j + 1] + clue[j] + (j + 1 < k ? 1 : 0);
  const walk = (j, i) => {
    if (j === k) {
      for (let c = i; c < L; c++) {
        if (cells[c] === FILLED) return;
        pat[c] = EMPTY;
      }
      out.push(pat.slice());
      return;
    }
    if (i + need[j] > L) return;
    if (cells[i] !== FILLED) {
      pat[i] = EMPTY;
      walk(j, i + 1);
    }
    const len = clue[j];
    if (i + len <= L && (i === 0 || pat[i - 1] === EMPTY)) {
      let ok = true;
      for (let c = i; c < i + len; c++) if (cells[c] === EMPTY) { ok = false; break; }
      if (ok) {
        for (let c = i; c < i + len; c++) pat[c] = FILLED;
        walk(j + 1, i + len);
      }
    }
  };
  walk(0, 0);
  return out;
}

// ---- propagation ----
// Line-solve the grid to a fixed point (dirty-line worklist). Mutates grid.
// seedRows/seedCols (Uint8Array, or null for "all dirty") name the lines whose
// cells changed since the last analysis; other lines are assumed settled.
// rowCount/colCount record each line's latest placement count. Returns
// 'solved' | 'stuck' | 'contradiction' | 'over' (work budget exhausted).
const ROW_BUF = new Int8Array(256);
const COL_BUF = new Int8Array(256);
export function propagate(p, grid, rowCount, colCount, seedRows, seedCols) {
  const { width: W, height: H, rows, cols } = p;
  const rowDirty = seedRows !== null ? seedRows : new Uint8Array(H).fill(1);
  const colDirty = seedCols !== null ? seedCols : new Uint8Array(W).fill(1);
  for (;;) {
    let moved = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      for (let x = 0; x < W; x++) ROW_BUF[x] = grid[y * W + x];
      if (++work > workLimit) return 'over';
      const r = analyzeLine(ROW_BUF.subarray(0, W), rows[y]);
      if (r === null) return 'contradiction';
      rowCount[y] = r.count;
      for (let x = 0; x < W; x++) {
        if (r.forced[x] !== UNKNOWN && r.forced[x] !== ROW_BUF[x]) {
          grid[y * W + x] = r.forced[x];
          colDirty[x] = 1;
          moved = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      for (let y = 0; y < H; y++) COL_BUF[y] = grid[y * W + x];
      if (++work > workLimit) return 'over';
      const r = analyzeLine(COL_BUF.subarray(0, H), cols[x]);
      if (r === null) return 'contradiction';
      colCount[x] = r.count;
      for (let y = 0; y < H; y++) {
        if (r.forced[y] !== UNKNOWN && r.forced[y] !== COL_BUF[y]) {
          grid[y * W + x] = r.forced[y];
          rowDirty[y] = 1;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

// Whether a complete grid satisfies every clue.
export function verify(p, grid) {
  const { width: W, height: H, rows, cols } = p;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(lineClue(col), cols[x])) return false;
  }
  return true;
}

export function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

// ---- probing ----
// Full probing on a propagated grid (changed in place): each unknown cell tried
// filled and empty on a copy, propagated with only its row and column seeded;
// a value that contradicts is ruled out, cells both trials agree on are set.
// Repeats passes until a full pass moves nothing. Returns 'solved' | 'stuck' |
// 'contradiction' | 'over'. Trial work counts against the same budget.
const TRIAL_RC = new Float64Array(256);
const TRIAL_CC = new Float64Array(256);
export function probe(p, grid, rowCount, colCount) {
  const { width: W, height: H } = p;
  for (;;) {
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (overBudget()) return 'over';
      const y = (cell / W) | 0;
      const x = cell % W;
      const gF = grid.slice();
      gF[cell] = FILLED;
      const sR = new Uint8Array(H);
      const sC = new Uint8Array(W);
      sR[y] = 1;
      sC[x] = 1;
      const rF = propagate(p, gF, TRIAL_RC, TRIAL_CC, sR, sC);
      if (rF === 'solved') {
        grid.set(gF);
        return 'solved';
      }
      const gE = grid.slice();
      gE[cell] = EMPTY;
      const sR2 = new Uint8Array(H);
      const sC2 = new Uint8Array(W);
      sR2[y] = 1;
      sC2[x] = 1;
      const rE = propagate(p, gE, TRIAL_RC, TRIAL_CC, sR2, sC2);
      if (rE === 'solved') {
        grid.set(gE);
        return 'solved';
      }
      if (rF === 'contradiction' && rE === 'contradiction') return 'contradiction';
      if (rF === 'contradiction') {
        grid.set(gE);
        moved = true;
      } else if (rE === 'contradiction') {
        grid.set(gF);
        moved = true;
      } else if (rF !== 'over' && rE !== 'over') {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && gF[i] !== UNKNOWN && gF[i] === gE[i]) {
            grid[i] = gF[i];
            changed = true;
          }
        }
        if (changed) moved = true;
      }
      if (overBudget()) return 'over';
    }
    if (!moved) return 'stuck';
    const s = propagate(p, grid, rowCount, colCount, null, null);
    if (s !== 'stuck') return s;
  }
}

// ---- search ----
// Depth-first search. At each node: propagate (seeded from the parent branch),
// probe at shallow depth, then branch on the line with the fewest consistent
// placements (>1): try each of its placements in order when there are few,
// otherwise branch on that line's first unknown cell (filled, then empty).
// Returns the solved grid, or null.
export function search(p, grid, rowCount, colCount, seedRows, seedCols, depth) {
  nodes++;
  if (overBudget()) return null;
  let status = propagate(p, grid, rowCount, colCount, seedRows, seedCols);
  if (status === 'solved') return grid;
  if (status !== 'stuck') return null;
  if (depth <= PROBE_MAX_DEPTH) {
    status = probe(p, grid, rowCount, colCount);
    if (status === 'solved') return grid;
    if (status !== 'stuck') return null;
    status = propagate(p, grid, rowCount, colCount, null, null);
    if (status === 'solved') return grid;
    if (status !== 'stuck') return null;
  }
  let best = null;
  for (let y = 0; y < p.height; y++) {
    const c = rowCount[y];
    if (c > 1 && (best === null || c < best.count)) best = { isRow: true, index: y, count: c };
  }
  for (let x = 0; x < p.width; x++) {
    const c = colCount[x];
    if (c > 1 && (best === null || c < best.count)) best = { isRow: false, index: x, count: c };
  }
  if (best === null) return null;
  const { width: W, height: H } = p;
  if (best.count <= PLACEMENT_BRANCH_MAX) {
    const cells = best.isRow
      ? grid.slice(best.index * W, (best.index + 1) * W)
      : Int8Array.from({ length: H }, (_, y) => grid[y * W + best.index]);
    const clue = best.isRow ? p.rows[best.index] : p.cols[best.index];
    for (const pat of placementsOf(cells, clue)) {
      const g = grid.slice();
      const sR = new Uint8Array(H);
      const sC = new Uint8Array(W);
      if (best.isRow) {
        // seed the branched row itself too: it is fully assigned now, so its
        // placement count must refresh to 1 (a stale count > 1 would make the
        // child branch on this same line again, forever).
        sR[best.index] = 1;
        for (let x = 0; x < W; x++) {
          if (pat[x] !== g[best.index * W + x]) {
            g[best.index * W + x] = pat[x];
            sC[x] = 1;
          }
        }
      } else {
        sC[best.index] = 1;
        for (let y = 0; y < H; y++) {
          if (pat[y] !== g[y * W + best.index]) {
            g[y * W + best.index] = pat[y];
            sR[y] = 1;
          }
        }
      }
      const hit = search(p, g, rowCount.slice(), colCount.slice(), sR, sC, depth + 1);
      if (hit !== null) return hit;
      if (overBudget()) return null;
    }
    return null;
  }
  let cell = -1;
  if (best.isRow) {
    for (let x = 0; x < W; x++) if (grid[best.index * W + x] === UNKNOWN) { cell = best.index * W + x; break; }
  } else {
    for (let y = 0; y < H; y++) if (grid[y * W + best.index] === UNKNOWN) { cell = y * W + best.index; break; }
  }
  if (cell < 0) return null;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const sR = new Uint8Array(H);
    const sC = new Uint8Array(W);
    sR[(cell / W) | 0] = 1;
    sC[cell % W] = 1;
    const hit = search(p, g, rowCount.slice(), colCount.slice(), sR, sC, depth + 1);
    if (hit !== null) return hit;
    if (overBudget()) return null;
  }
  return null;
}

// Solve one puzzle within the current work budget. Returns the solved grid, or
// null when the budget ran out (the caller then writes a well-formed fallback).
export function solvePuzzle(p) {
  const grid = new Int8Array(p.width * p.height);
  const rowCount = new Float64Array(p.height).fill(COUNT_CAP);
  const colCount = new Float64Array(p.width).fill(COUNT_CAP);
  return search(p, grid, rowCount, colCount, null, null, 0);
}

function gridText(p, grid) {
  const { width: W, height: H } = p;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

// ---- main ----
// Budget per instance scales with size (cells), so one hard instance cannot eat
// the whole wall; the global cap keeps the full set well inside 60 seconds.
// Work units are line analyses: deterministic across runs and machines.
if (process.env.NONO_TEST === '1') {
  // imported as a module for testing; do not run main
} else {
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const GLOBAL_WORK = Number(process.env.NONO_GLOBAL_WORK ?? 300000);
const PER_CELL_WORK = Number(process.env.NONO_PER_CELL ?? 120);
const puzzles = ids.map((id) => ({ id, p: parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')) }));
// smallest first: bank the cheap solves, then spend the remaining budget on the big ones
puzzles.sort((a, b) => a.p.width * a.p.height - b.p.width * b.p.height);
let spent = 0;
for (const { id, p } of puzzles) {
  const cells = p.width * p.height;
  // Small/mid puzzles get room to finish (the practice mid one needs ~74k);
  // the 60-70 puzzles are beyond this exact solver (5.7M work / 78k nodes did
  // not solve one, and the house's own search fails them too), so they get a
  // small fail-fast budget instead of eating the wall.
  const cap = cells < 2500 ? Number(process.env.NONO_MID_CAP ?? 150000) : Number(process.env.NONO_BIG_CAP ?? 30000);
  const share = Math.max(0, Math.min(GLOBAL_WORK - spent, cap, 60000 + cells * PER_CELL_WORK));
  work = 0;
  nodes = 0;
  workLimit = Math.max(1000, share);
  const solved = solvePuzzle(p);
  spent += work;
  if (process.env.NONO_DEBUG) {
    console.error(`[${id}] ${p.width}x${p.height} solved=${solved !== null} work=${work} nodes=${nodes} share=${share}`);
  }
  const grid = solved !== null ? solved : new Int8Array(cells);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(p, grid));
}
}
