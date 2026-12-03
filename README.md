# LINE+PROBE — a nonogram solver

[![Competition](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Klowor2002/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Klowor2002/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)

Entry for make.fun's [Build the best nonogram solver, 2 December 2026](https://make.fun/c/nonogram-solver-01-run-20261202) bounty ($150 in USDC, top 50 paid).

`main.ts` (Node 22, standard library only) reads every instance under
`/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` — one run,
all 10 instances, fully deterministic: the search is budgeted by fixed node
counts, never by the clock, and uses no randomness, environment, or network
input.

## Method

1. **Exact line deduction.** Each row and column is modelled as a small
   automaton whose states are "between blocks" or "inside block *j* with *r*
   cells placed". A forward pass collects the states reachable under the
   cells already known, a backward pass collects the states that can still
   complete the line, and a cell is forced when only one of its two values
   is carried by a forward/backward pair — exactly the intersection of all
   placements consistent with the clue.
2. **Propagation** of line deduction over all rows and columns to a
   fixpoint, driven by a queue of the lines touched by changed cells.
3. **Probing by counting.** A forward/backward counting pass over the same
   automaton counts each line's completions and how many of them fill or
   empty each cell. A cell's row and column fill-shares are multiplied into
   a fill/empty estimate; counts are memoised per exact line state.
4. **Backtracking DFS** on the most one-sided undecided cell, favoured value
   first, propagating after every guess. Per-instance node budgets weighted
   by grid area bound the work, so the whole set stays far inside the
   60-second wall even when a search runs dry — that instance then writes
   its best partial grid in the required format and the others still score.

## Run

```sh
node main.ts   # with /input and /output mounted, as the grader runs it
```
