# Nonogram Solver v1

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/weni2601/tiny-nonogram-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/weni2601/tiny-nonogram-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fresh nonogram (paint-by-numbers) solver for the make.fun bounty "Build the best nonogram solver, 2 December 2026". Written from scratch in this session from the solver strategy in the research notes; no baseline or starter code was copied.

## How it works

- **Exact line solver:** forward/backward placement DP computes the cells that are forced filled or empty from every placement consistent with the clues and the known cells.
- **Propagation:** a dirty-line worklist re-analyzes lines until a fixpoint.
- **Full-cell probing** at search depth ≤ 1: try each unknown cell filled and empty, propagate, and keep forced cells / detect contradictions.
- **DFS branching** on the most-constrained line (fewest consistent placements, ≤ 256) or, failing that, a single cell (filled first, then empty). Branching order is deterministic.
- **Deterministic work budget** (never wall-clock): work is counted in line analyses, `GLOBAL_WORK = 300,000`, instances processed smallest first. If the budget runs out, it answers a well-formed empty grid so the entry still counts as answered.

## Dev results (official `makefun grade-local`)

- Practice score **600,000 / 1,000,000** (instances i001–i006 solved, i007–i010 = 0; all-or-nothing per instance). House baseline `line-guess 1.0.0` scores **200,000** on the same set — this entry is 3× the baseline and prize-eligible.
- Fresh sets generated from the kit generator: 500,000 / 600,000 / 600,000 — expected final-set score ~500,000–600,000.
- Deterministic: two runs byte-identical. Runtime ~8.5 s for all 10 instances (limit 60 s).

## Play

`main.ts` (Node 22, stdlib only) reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` — one line per row, `#` filled / `.` empty.

## License

0BSD — see LICENSE.
