// LINE+PROBE — a nonogram solver written from scratch for make.fun.
//
// Method (deterministic; the search is budgeted by node counts, never by the
// clock, and no random, environment or network input is used):
//   1. Exact line deduction. Every row and column is modelled as a small
//      automaton whose states are "between blocks" or "inside block j with r
//      cells placed". A forward pass collects the states reachable under the
//      cells already known, a backward pass collects the states that can
//      still complete the line, and a cell is forced when only one of its two
//      values is carried by a forward/backward pair. That is exactly the
//      intersection of all placements consistent with the clue.
//   2. Propagation: line deduction is applied to rows and columns until a
//      fixpoint (a queue holds the lines touched by changed cells).
//   3. Probing by counting: for every line, a forward/backward counting pass
//      over the same automaton counts its completions and, for each cell, how
//      many completions fill it and how many leave it empty. A cell's row and
//      column fill-shares are multiplied into a fill/empty estimate — the
//      cell the two lines together judge most one-sided is probed first.
//      Counts are memoised per exact line state, so unchanged lines are not
//      recounted while the search moves.
//   4. Backtracking DFS: branch on the most one-sided undecided cell, trying
//      its favoured value first, propagate after every guess, and backtrack
//      on contradiction. Per-instance node budgets (fixed counts, weighted
//      by grid area)
//      bound the work; an instance whose budget runs out still writes its
//      best partial grid in the required format, so the run never overruns
//      its wall and the other instances still score.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

function parsePuzzle(text) {
  const lines = text.trim().split("\n");
  const head = lines[0].trim().split(/\s+/).map(Number);
  const width = head[0];
  const height = head[1];
  const clue = (s) => {
    const t = s.trim();
    if (t === "0" || t === "") return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  const cols = [];
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

function buildLine(kind, index, clueArr, n, cellIndices) {
  const m = clueArr.length;
  const off = new Array(m);
  let sum = 0;
  for (let j = 0; j < m; j++) { off[j] = sum; sum += clueArr[j]; }
  const base = m + 1;
  const S = base + sum;
  const transF = new Int32Array(S).fill(-1);
  const transW = new Int32Array(S).fill(-1);
  for (let j = 0; j <= m; j++) {
    transW[j] = j;
    if (j < m) transF[j] = base + off[j];
  }
  for (let j = 0; j < m; j++) {
    for (let r = 1; r <= clueArr[j]; r++) {
      const s = base + off[j] + (r - 1);
      if (r < clueArr[j]) transF[s] = s + 1;
      if (r === clueArr[j]) transW[s] = j + 1;
    }
  }
  const accept = new Uint8Array(S);
  accept[m] = 1;
  if (m > 0) accept[base + off[m - 1] + clueArr[m - 1] - 1] = 1;
  return { kind, index, clue: clueArr, n, cells: cellIndices, S, transF, transW, accept };
}

function makeSolver(puzzle) {
  const W = puzzle.width;
  const H = puzzle.height;
  const lines = [];
  for (let y = 0; y < H; y++) {
    const cells = new Int32Array(W);
    for (let x = 0; x < W; x++) cells[x] = y * W + x;
    lines.push(buildLine(0, y, puzzle.rows[y], W, cells));
  }
  for (let x = 0; x < W; x++) {
    const cells = new Int32Array(H);
    for (let y = 0; y < H; y++) cells[y] = y * W + x;
    lines.push(buildLine(1, x, puzzle.cols[x], H, cells));
  }
  const L = lines.length;
  let maxN = 0;
  let maxS = 0;
  for (const l of lines) { maxN = Math.max(maxN, l.n); maxS = Math.max(maxS, l.S); }
  const fwdU = new Uint8Array((maxN + 1) * maxS);
  const bwdU = new Uint8Array((maxN + 1) * maxS);
  const fwdC = new Float64Array((maxN + 1) * maxS);
  const bwdC = new Float64Array((maxN + 1) * maxS);
  const valsScratch = new Int8Array(maxN);

  function deduceLine(line, grid) {
    const n = line.n;
    const S = line.S;
    const vals = valsScratch;
    for (let i = 0; i < n; i++) vals[i] = grid[line.cells[i]];
    fwdU.fill(0, 0, (n + 1) * S);
    bwdU.fill(0, 0, (n + 1) * S);
    fwdU[0] = 1;
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      const cur = i * S;
      const nxt = (i + 1) * S;
      for (let s = 0; s < S; s++) {
        if (!fwdU[cur + s]) continue;
        if (v !== EMPTY) { const t = line.transF[s]; if (t >= 0) fwdU[nxt + t] = 1; }
        if (v !== FILLED) { const t = line.transW[s]; if (t >= 0) fwdU[nxt + t] = 1; }
      }
    }
    let ok = false;
    for (let s = 0; s < S; s++) if (fwdU[n * S + s] && line.accept[s]) { ok = true; break; }
    if (!ok) return null;
    for (let s = 0; s < S; s++) if (line.accept[s]) bwdU[n * S + s] = 1;
    for (let i = n - 1; i >= 0; i--) {
      const v = vals[i];
      const cur = i * S;
      const nxt = (i + 1) * S;
      for (let s = 0; s < S; s++) {
        if (v !== EMPTY) { const t = line.transF[s]; if (t >= 0 && bwdU[nxt + t]) { bwdU[cur + s] = 1; continue; } }
        if (v !== FILLED) { const t = line.transW[s]; if (t >= 0 && bwdU[nxt + t]) bwdU[cur + s] = 1; }
      }
    }
    const forced = [];
    for (let i = 0; i < n; i++) {
      if (vals[i] !== UNKNOWN) continue;
      let canF = false;
      let canW = false;
      const cur = i * S;
      const nxt = (i + 1) * S;
      for (let s = 0; s < S; s++) {
        if (!fwdU[cur + s]) continue;
        if (!canF) { const t = line.transF[s]; if (t >= 0 && bwdU[nxt + t]) canF = true; }
        if (!canW) { const t = line.transW[s]; if (t >= 0 && bwdU[nxt + t]) canW = true; }
        if (canF && canW) break;
      }
      if (!canF && !canW) return null;
      if (canF && !canW) forced.push([line.cells[i], FILLED]);
      else if (canW && !canF) forced.push([line.cells[i], EMPTY]);
    }
    return forced;
  }

  function countLine(line, grid) {
    const n = line.n;
    const S = line.S;
    const vals = valsScratch;
    for (let i = 0; i < n; i++) vals[i] = grid[line.cells[i]];
    fwdC.fill(0, 0, (n + 1) * S);
    bwdC.fill(0, 0, (n + 1) * S);
    fwdC[0] = 1;
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      const cur = i * S;
      const nxt = (i + 1) * S;
      for (let s = 0; s < S; s++) {
        const c = fwdC[cur + s];
        if (!c) continue;
        if (v !== EMPTY) { const t = line.transF[s]; if (t >= 0) fwdC[nxt + t] += c; }
        if (v !== FILLED) { const t = line.transW[s]; if (t >= 0) fwdC[nxt + t] += c; }
      }
    }
    let total = 0;
    for (let s = 0; s < S; s++) if (line.accept[s]) total += fwdC[n * S + s];
    if (total === 0) return null;
    for (let s = 0; s < S; s++) if (line.accept[s]) bwdC[n * S + s] = 1;
    for (let i = n - 1; i >= 0; i--) {
      const v = vals[i];
      const cur = i * S;
      const nxt = (i + 1) * S;
      for (let s = 0; s < S; s++) {
        let c = 0;
        if (v !== EMPTY) { const t = line.transF[s]; if (t >= 0) c += bwdC[nxt + t]; }
        if (v !== FILLED) { const t = line.transW[s]; if (t >= 0) c += bwdC[nxt + t]; }
        bwdC[cur + s] = c;
      }
    }
    const fillCounts = new Float64Array(n);
    const whiteCounts = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const cur = i * S;
      const nxt = (i + 1) * S;
      let f = 0;
      let w = 0;
      for (let s = 0; s < S; s++) {
        const c = fwdC[cur + s];
        if (!c) continue;
        const tf = line.transF[s];
        if (tf >= 0) f += c * bwdC[nxt + tf];
        const tw = line.transW[s];
        if (tw >= 0) w += c * bwdC[nxt + tw];
      }
      fillCounts[i] = f;
      whiteCounts[i] = w;
    }
    return { total, fillCounts, whiteCounts };
  }

  const lineCache = new Map();
  function countLineCached(line, grid) {
    let key = line.kind * 10000 + line.index + "|";
    for (let i = 0; i < line.n; i++) key += grid[line.cells[i]];
    const hit = lineCache.get(key);
    if (hit !== undefined) return hit;
    const c = countLine(line, grid);
    if (lineCache.size > 30000) lineCache.clear();
    lineCache.set(key, c);
    return c;
  }

  function propagate(grid, seedCells) {
    const queue = [];
    const inQ = new Uint8Array(L);
    const push = (li) => { if (!inQ[li]) { inQ[li] = 1; queue.push(li); } };
    if (seedCells === null) {
      for (let li = 0; li < L; li++) push(li);
    } else {
      for (const cell of seedCells) {
        push(Math.floor(cell / W));
        push(H + (cell % W));
      }
    }
    let head = 0;
    while (head < queue.length) {
      const li = queue[head++];
      inQ[li] = 0;
      const line = lines[li];
      const forced = deduceLine(line, grid);
      if (forced === null) return false;
      for (const pair of forced) {
        const cell = pair[0];
        const value = pair[1];
        if (grid[cell] === UNKNOWN) {
          grid[cell] = value;
          if (line.kind === 0) push(H + (cell % W));
          else push(Math.floor(cell / W));
        } else if (grid[cell] !== value) {
          return false;
        }
      }
    }
    return true;
  }

  function estimates(grid) {
    const pf = new Float64Array(grid.length).fill(1);
    const pw = new Float64Array(grid.length).fill(1);
    const seen = new Uint8Array(grid.length);
    for (let li = 0; li < L; li++) {
      const line = lines[li];
      let hasU = false;
      for (let i = 0; i < line.n; i++) if (grid[line.cells[i]] === UNKNOWN) { hasU = true; break; }
      if (!hasU) continue;
      const c = countLineCached(line, grid);
      if (c === null) return null;
      for (let i = 0; i < line.n; i++) {
        const gi = line.cells[i];
        if (grid[gi] !== UNKNOWN) continue;
        const tot = c.fillCounts[i] + c.whiteCounts[i];
        if (tot === 0) return null;
        pf[gi] *= c.fillCounts[i] / tot;
        pw[gi] *= c.whiteCounts[i] / tot;
        seen[gi] = 1;
      }
    }
    let best = null;
    for (let gi = 0; gi < grid.length; gi++) {
      if (grid[gi] !== UNKNOWN || !seen[gi]) continue;
      const tot = pf[gi] + pw[gi];
      if (tot === 0) continue;
      const bias = Math.max(pf[gi], pw[gi]) / tot;
      if (best === null || bias > best.bias) {
        best = { cell: gi, value: pf[gi] >= pw[gi] ? FILLED : EMPTY, bias };
      }
    }
    return best;
  }

  function dfs(grid, budget) {
    let complete = true;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) { complete = false; break; }
    if (complete) return grid;
    const top = estimates(grid);
    if (top === null) return null;
    const order = top.value === FILLED ? [FILLED, EMPTY] : [EMPTY, FILLED];
    for (const value of order) {
      if (budget.nodes <= 0) { budget.aborted = true; return null; }
      budget.nodes--;
      const tg = Int8Array.from(grid);
      tg[top.cell] = value;
      if (!propagate(tg, [top.cell])) continue;
      const solved = dfs(tg, budget);
      if (solved !== null) return solved;
      if (budget.aborted) return null;
    }
    return null;
  }

  function solve() {
    const grid = new Int8Array(W * H);
    if (!propagate(grid, null)) return grid;
    const area = W * H;
    // Work budget in weighted nodes: a node on a large grid costs more, so
    // it is charged proportionally to the area. The caps keep the whole set
    // far inside the 60-second wall even if every search runs dry.
    const weight = Math.max(1, Math.round(area / 1000));
    const units = area <= 700 ? 1200 : area <= 1300 ? 2000 : area <= 2600 ? 3200 : 2000;
    const budget = { nodes: Math.floor(units / weight), aborted: false };
    const solved = dfs(grid, budget);
    return solved === null ? grid : solved;
  }

  return { solve };
}

function main() {
  const inDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const ids = readdirSync(inDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const puzzles = [];
  for (const id of ids) {
    const text = readFileSync(join(inDir, id, "puzzle.txt"), "utf8");
    puzzles.push({ id, puzzle: parsePuzzle(text) });
  }
  // Solve smaller instances first; the order is a function of the puzzle
  // sizes only, so the outputs are identical on every run.
  puzzles.sort((a, b) => (a.puzzle.width * a.puzzle.height - b.puzzle.width * b.puzzle.height) || (a.id < b.id ? -1 : 1));
  for (const item of puzzles) {
    const solver = makeSolver(item.puzzle);
    const grid = solver.solve();
    const rows = [];
    for (let y = 0; y < item.puzzle.height; y++) {
      let row = "";
      for (let x = 0; x < item.puzzle.width; x++) {
        row += grid[y * item.puzzle.width + x] === FILLED ? "#" : ".";
      }
      rows.push(row);
    }
    mkdirSync(join(outDir, item.id), { recursive: true });
    writeFileSync(join(outDir, item.id, "solution.txt"), rows.join("\n") + "\n");
  }
}

main();
