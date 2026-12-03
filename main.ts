// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Written from scratch: exact line solving by forward/backward DP over block
// placements, fixpoint propagation over rows and columns, then deterministic
// depth-first search branching on the most constrained line. Work budgets are
// counted in search nodes only -- the wall clock is never read, so two runs
// on the same input produce byte-identical output.
//
// Usage: node main.ts   (reads $MAKEFUN_INPUT_DIR or /input, writes
// $MAKEFUN_OUTPUT_DIR or /output)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

type Puzzle = {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
};

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (l: string): number[] =>
    l.trim() === '0' || l.trim() === '' ? [] : l.trim().split(/\s+/).map(Number);
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y] ?? '0'));
  const cols: number[][] = [];
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x] ?? '0'));
  return { width, height, rows, cols };
}

function clueOfLine(cells: number[]): number[] {
  const out: number[] = [];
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

function sameClue(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Exact line analysis by dynamic programming.
//
// fwd[i][j] = number of ways (capped) to place the first j blocks inside the
// first i cells; bwd[i][j] = number of ways to place the last j blocks inside
// cells [i, n). From these, every cell's "can be filled" / "can be empty"
// counts follow, which give both the forced cells and the branching signal.
// ---------------------------------------------------------------------------

type LineInfo = {
  total: number;
  filledWays: Float64Array;
  emptyWays: Float64Array;
};

// Scratch buffers reused across analyzeLine calls (single-threaded, each
// caller consumes the result before the next call). Grown on demand.
let _bufN = 0;
let _bufM = 0;
let _fwd = new Float64Array(0);
let _bwd = new Float64Array(0);
let _canFill = new Int32Array(0);
let _filledWays = new Float64Array(0);
let _emptyWays = new Float64Array(0);

function ensureBuffers(n: number, m: number): void {
  if (n <= _bufN && m <= _bufM) return;
  _bufN = Math.max(n, _bufN);
  _bufM = Math.max(m, _bufM);
  const W = _bufM + 1;
  _fwd = new Float64Array((_bufN + 1) * W);
  _bwd = new Float64Array((_bufN + 1) * W);
  _canFill = new Int32Array(_bufN + 1);
  _filledWays = new Float64Array(_bufN);
  _emptyWays = new Float64Array(_bufN);
}

function analyzeLine(clues: number[], known: Int8Array, cap: number): LineInfo {
  const n = known.length;
  const m = clues.length;
  const W = m + 1;
  ensureBuffers(n, m);
  const fwd = _fwd;
  const bwd = _bwd;
  const canFill = _canFill;
  const filledWays = _filledWays;
  const emptyWays = _emptyWays;
  const stride = _bufM + 1;

  // Prefix sums of "cell can be filled" for O(1) block-fit tests.
  canFill[0] = 0;
  for (let i = 0; i < n; i++) canFill[i + 1] = canFill[i] + (known[i] !== EMPTY ? 1 : 0);
  const blockFits = (s: number, e: number): boolean => canFill[e] - canFill[s] === e - s;

  // Clear the fwd/bwd region we will use.
  fwd.fill(0, 0, (n + 1) * stride);
  bwd.fill(0, 0, (n + 1) * stride);

  fwd[0] = 1;
  for (let i = 1; i <= n; i++) {
    fwd[i * stride] = known[i - 1] !== FILLED ? fwd[(i - 1) * stride] : 0;
  }
  for (let j = 1; j <= m; j++) {
    const len = clues[j - 1]!;
    for (let i = 1; i <= n; i++) {
      let v = known[i - 1] !== FILLED ? fwd[(i - 1) * stride + j] : 0;
      const s = i - len;
      if (s >= 0 && blockFits(s, i)) {
        if (s === 0) {
          if (j === 1) v += 1;
        } else if (known[s - 1] !== FILLED) {
          v += fwd[(s - 1) * stride + (j - 1)];
        }
      }
      fwd[i * stride + j] = v > cap ? cap : v;
    }
  }

  bwd[n * stride] = 1;
  for (let i = n - 1; i >= 0; i--) {
    bwd[i * stride] = known[i] !== FILLED ? bwd[(i + 1) * stride] : 0;
  }
  for (let j = 1; j <= m; j++) {
    const len = clues[m - j]!;
    for (let i = n - 1; i >= 0; i--) {
      let v = known[i] !== FILLED ? bwd[(i + 1) * stride + j] : 0;
      const e = i + len;
      if (e <= n && blockFits(i, e)) {
        if (e === n) {
          if (j === 1) v += 1;
        } else if (known[e] !== FILLED) {
          v += bwd[(e + 1) * stride + (j - 1)];
        }
      }
      bwd[i * stride + j] = v > cap ? cap : v;
    }
  }

  const total = fwd[n * stride + m];
  filledWays.fill(0, 0, n);
  emptyWays.fill(0, 0, n);

  for (let p = 0; p < n; p++) {
    // Empty at p: first j blocks in [0, p), last m-j blocks in [p+1, n).
    let ew = 0;
    for (let j = 0; j <= m; j++) {
      ew += fwd[p * stride + j] * bwd[(p + 1) * stride + (m - j)];
      if (ew >= cap) {
        ew = cap;
        break;
      }
    }
    emptyWays[p] = ew;
  }
  // Filled at p: iterate placements (block j starting at s) once and add
  // their weight to every cell the block covers.
  for (let j = 0; j < m; j++) {
    const len = clues[j]!;
    for (let s = 0; s + len <= n; s++) {
      const e = s + len;
      if (!blockFits(s, e)) continue;
      let pre = 0;
      if (s === 0) {
        if (j === 0) pre = 1;
      } else if (known[s - 1] !== FILLED) {
        pre = fwd[(s - 1) * stride + j];
      }
      if (pre === 0) continue;
      let suf = 0;
      if (e === n) {
        if (j === m - 1) suf = 1;
      } else if (known[e] !== FILLED) {
        suf = bwd[(e + 1) * stride + (m - 1 - j)];
      }
      if (suf === 0) continue;
      const add = pre * suf;
      for (let k = s; k < e; k++) {
        const nv = filledWays[k]! + add;
        filledWays[k] = nv > cap ? cap : nv;
      }
    }
  }

  return { total, filledWays, emptyWays };
}

// ---------------------------------------------------------------------------
// Grid + propagation
// ---------------------------------------------------------------------------

class Solver {
  p: Puzzle;
  grid: Int8Array;
  nodes = 0;
  budget = 0;
  exhausted = false;

  constructor(p: Puzzle) {
    this.p = p;
    this.grid = new Int8Array(p.width * p.height).fill(UNKNOWN);
  }

  // Extract a line's known cells into a scratch array.
  lineKnown(line: number, out: Int8Array): void {
    const { width, height } = this.p;
    if (line < height) {
      const y = line;
      for (let x = 0; x < width; x++) out[x] = this.grid[y * width + x]!;
    } else {
      const x = line - height;
      for (let y = 0; y < height; y++) out[y] = this.grid[y * width + x]!;
    }
  }

  // Propagate to a fixpoint. `seed` holds the lines to check first; every
  // other line is already at a fixpoint from the parent state, so only lines
  // crossed by a changed cell ever need re-checking. Returns false on
  // contradiction.
  propagate(seed?: number[]): boolean {
    const { width, height, rows, cols } = this.p;
    const nLines = height + width;
    const queue: number[] = [];
    const inQueue = new Uint8Array(nLines);
    const seeds = seed ?? Array.from({ length: nLines }, (_, l) => l);
    for (const l of seeds) {
      queue.push(l);
      inQueue[l] = 1;
    }
    const scratch = new Int8Array(Math.max(width, height));
    let head = 0;
    while (head < queue.length) {
      const line = queue[head++]!;
      inQueue[line] = 0;
      const isRow = line < height;
      const clues = isRow ? rows[line]! : cols[line - height]!;
      const len = isRow ? width : height;
      this.lineKnown(line, scratch);
      const sub = scratch.subarray(0, len);
      const info = analyzeLine(clues, sub, 2);
      if (info.total === 0) return false;
      for (let i = 0; i < len; i++) {
        if (sub[i] !== UNKNOWN) continue;
        const fw = info.filledWays[i]!;
        const ew = info.emptyWays[i]!;
        let v = UNKNOWN;
        if (ew === 0 && fw > 0) v = FILLED;
        else if (fw === 0 && ew > 0) v = EMPTY;
        if (v === UNKNOWN) continue;
        let idx: number;
        let cross: number;
        if (isRow) {
          idx = line * width + i;
          cross = height + i;
        } else {
          idx = i * width + (line - height);
          cross = i;
        }
        this.grid[idx] = v;
        if (!inQueue[cross]) {
          queue.push(cross);
          inQueue[cross] = 1;
        }
      }
    }
    return true;
  }

  isComplete(): boolean {
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) return false;
    return true;
  }

  verify(): boolean {
    const { width, height, rows, cols } = this.p;
    for (let y = 0; y < height; y++) {
      const line: number[] = [];
      for (let x = 0; x < width; x++) line.push(this.grid[y * width + x]!);
      if (!sameClue(clueOfLine(line), rows[y]!)) return false;
    }
    for (let x = 0; x < width; x++) {
      const line: number[] = [];
      for (let y = 0; y < height; y++) line.push(this.grid[y * width + x]!);
      if (!sameClue(clueOfLine(line), cols[x]!)) return false;
    }
    return true;
  }

  // Choose a branch: the line with the fewest unknown cells, then within it
  // the unknown cell whose filled/empty split is most balanced. Returns the
  // cell index and the value to try first.
  chooseBranch(): { idx: number; first: number } {
    const { width, height, rows, cols } = this.p;
    const scratch = new Int8Array(Math.max(width, height));
    let bestLine = -1;
    let bestUnknown = Infinity;
    for (let line = 0; line < height + width; line++) {
      const isRow = line < height;
      const len = isRow ? width : height;
      this.lineKnown(line, scratch);
      let unk = 0;
      for (let i = 0; i < len; i++) if (scratch[i] === UNKNOWN) unk++;
      if (unk > 0 && unk < bestUnknown) {
        bestUnknown = unk;
        bestLine = line;
      }
    }
    const isRow = bestLine < height;
    const clues = isRow ? rows[bestLine]! : cols[bestLine - height]!;
    const len = isRow ? width : height;
    this.lineKnown(bestLine, scratch);
    const sub = scratch.subarray(0, len);
    const info = analyzeLine(clues, sub, 4096);
    let bestPos = -1;
    let bestBalance = -1;
    let bestFirst = FILLED;
    for (let i = 0; i < len; i++) {
      if (sub[i] !== UNKNOWN) continue;
      const fw = info.filledWays[i]!;
      const ew = info.emptyWays[i]!;
      const balance = Math.min(fw, ew);
      if (balance > bestBalance) {
        bestBalance = balance;
        bestPos = i;
        bestFirst = fw >= ew ? FILLED : EMPTY;
      }
    }
    const idx = isRow ? bestLine * width + bestPos : bestPos * width + (bestLine - height);
    return { idx, first: bestFirst };
  }

  // Depth-first search with propagation at each node. `changed` is the cell
  // the parent just set (-1 at the root): only its row and column can gain
  // new information, because the parent state was already at a fixpoint.
  // Returns a solved grid or null. Sets exhausted when the node budget runs out.
  dfs(changed = -1): Int8Array | null {
    this.nodes++;
    if (this.nodes > this.budget) {
      this.exhausted = true;
      return null;
    }
    const seed =
      changed < 0
        ? undefined
        : [Math.floor(changed / this.p.width), this.p.height + (changed % this.p.width)];
    if (!this.propagate(seed)) return null;
    if (this.isComplete()) return this.verify() ? this.grid : null;
    const { idx, first } = this.chooseBranch();
    for (const v of [first, 1 - first]) {
      const saved = this.grid;
      this.grid = saved.slice();
      this.grid[idx] = v;
      const r = this.dfs(idx);
      if (r) return r;
      if (this.exhausted) {
        this.grid = saved;
        return null;
      }
      this.grid = saved;
    }
    return null;
  }

  // Best-effort completion when search fails: fill remaining unknowns by
  // majority vote from each row's line analysis, then columns, a few passes.
  fallbackComplete(): Int8Array {
    const { width, height, rows, cols } = this.p;
    const scratch = new Int8Array(Math.max(width, height));
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (let y = 0; y < height; y++) {
        this.lineKnown(y, scratch);
        const sub = scratch.subarray(0, width);
        const info = analyzeLine(rows[y]!, sub, 2);
        for (let x = 0; x < width; x++) {
          if (sub[x] !== UNKNOWN) continue;
          if (info.filledWays[x]! > 0 && info.emptyWays[x]! === 0) {
            this.grid[y * width + x] = FILLED;
            changed = true;
          } else if (info.emptyWays[x]! > 0 && info.filledWays[x]! === 0) {
            this.grid[y * width + x] = EMPTY;
            changed = true;
          }
        }
      }
      for (let x = 0; x < width; x++) {
        this.lineKnown(height + x, scratch);
        const sub = scratch.subarray(0, height);
        const info = analyzeLine(cols[x]!, sub, 2);
        for (let y = 0; y < height; y++) {
          if (sub[y] !== UNKNOWN) continue;
          if (info.filledWays[y]! > 0 && info.emptyWays[y]! === 0) {
            this.grid[y * width + x] = FILLED;
            changed = true;
          } else if (info.emptyWays[y]! > 0 && info.filledWays[y]! === 0) {
            this.grid[y * width + x] = EMPTY;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    // Anything still unknown: fill by row majority, default empty.
    for (let y = 0; y < height; y++) {
      this.lineKnown(y, scratch);
      const sub = scratch.subarray(0, width);
      const info = analyzeLine(rows[y]!, sub, 4096);
      for (let x = 0; x < width; x++) {
        if (this.grid[y * width + x] === UNKNOWN) {
          this.grid[y * width + x] =
            info.filledWays[x]! >= info.emptyWays[x]! ? FILLED : EMPTY;
        }
      }
    }
    return this.grid;
  }
}

// Node budget by puzzle size (max side). Solved puzzles need only a handful
// of nodes (practice: 2-92), while puzzles the DFS cannot crack burn any
// budget without solving, so budgets are kept modest: they capture every
// puzzle the search can realistically finish and cap the hopeless ones, so
// a whole 10-puzzle set stays far inside the 60 s wall. Budgets are work,
// not time, so runs are deterministic.
function nodeBudgetFor(side: number): number {
  if (side <= 30) return 3000;
  if (side <= 50) return 6000;
  return 2000;
}

function solvePuzzle(p: Puzzle, budget: number): { grid: Int8Array; solved: boolean; nodes: number } {
  const solver = new Solver(p);
  solver.budget = budget;
  const solved = solver.dfs();
  if (solved) return { grid: solved, solved: true, nodes: solver.nodes };
  // Search failed or ran out of budget: restart from scratch, propagate once,
  // and complete best-effort so the answer is always well-formed.
  const s2 = new Solver(p);
  s2.propagate();
  const grid = s2.fallbackComplete();
  return { grid, solved: s2.verify(), nodes: solver.nodes };
}

function gridToText(grid: Int8Array, width: number, height: number): string {
  const lines: string[] = [];
  for (let y = 0; y < height; y++) {
    let row = '';
    for (let x = 0; x < width; x++) row += grid[y * width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8');
    const p = parsePuzzle(text);
    const side = Math.max(p.width, p.height);
    const { grid, solved, nodes } = solvePuzzle(p, nodeBudgetFor(side));
    if (process.env.MAKEFUN_DEBUG) {
      console.error(`${id}: ${p.width}x${p.height} solved=${solved} nodes=${nodes}`);
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), gridToText(grid, p.width, p.height));
  }
}

main();
