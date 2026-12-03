# Nonogram Solver — make.fun `nonogram-solver-01-run-20261202`

[![Bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/tqphuong/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/tqphuong/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A nonogram solver for make.fun's "Build the best nonogram solver, 2 December 2026" bounty ($150 in USDC). One program answers all 10 puzzles of a set in a single run.

## How it works

- **Exact line solving** by forward/backward dynamic programming over block placements: for every row and column it computes, for each cell, whether it can be filled or empty in some completion, and fixes the forced cells. Iterated to a fixpoint over rows and columns.
- **Deterministic depth-first search** when propagation stalls: branches on the most constrained line's most balanced unknown cell, with propagation at every node. Search is budgeted purely by **work** (DFS nodes, sized by puzzle) — the wall clock is never read, so two runs on the same input produce byte-identical output.
- **Always answers every instance**: if a puzzle's search budget runs out, it falls back to a best-effort completion, so the answer is always well-formed (`#` / `.` rows of exactly the puzzle width).

## Run it

```sh
node main.ts
```

It reads `$MAKEFUN_INPUT_DIR` (default `/input`) and writes `$MAKEFUN_OUTPUT_DIR` (default `/output`), one `solution.txt` per instance under `/output/<id>/`. Local check on the kit's practice set:

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Practice results

On the kit's practice set: **500,000 / 1,000,000** (5 of 10 puzzles solved, all 10 answered) in ~11 s wall for the whole set — well above the house baseline line-guess 1.0.0, which scores 200,000 on the same set. Two freshly drawn sets from the kit generator scored 500,000 and 400,000, and repeated runs are byte-identical.

## Layout

- `main.ts` — the solver (Node 22, erasable TypeScript, built-ins only)
- `LICENSE` — MIT

Optional: earn referral rewards, a second way to make money — https://make.fun/r/3ccwy03x
