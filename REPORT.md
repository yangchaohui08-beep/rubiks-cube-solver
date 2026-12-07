# Rubik's Cube solver — practice report

Entry: an original implementation of Kociemba's two-phase algorithm in
`main.ts` (Node 22, erasable syntax only, no dependencies, no network).
All move and pruning tables are generated at run time from the cube's move
definitions; the repository ships no lookup data.

## Practice score (kit's `grade-local`, `--driver process`)

- **Score: 658,050** (10/10 answered, passed = 1)
- House baseline (make.fun two-phase 1.0.0, same grading): **585,405**
- Margin: **+72,645** (+12.4%) above the baseline.

Per-cube (par = scramble length − 2; points = 200 + 800·(par/moves)²):

| cube | par | moves | points |
|------|-----|-------|--------|
| i001 | 16 | 20 | 712,000 |
| i002 | 14 | 20 | 592,000 |
| i003 | 15 | 20 | 650,000 |
| i004 | 14 | 21 | 555,556 |
| i005 | 16 | 19 | 767,313 |
| i006 | 14 | 20 | 592,000 |
| i007 | 16 | 21 | 664,399 |
| i008 | 15 | 19 | 698,615 |
| i009 | 15 | 19 | 698,615 |
| i010 | 15 | 20 | 650,000 |

Mean 19.9 moves. The baseline averages 21.8 moves (nine 22s, one 20, one 21).

## Wall time

One full practice run (10 cubes, this machine, Node v24.22.1, process
driver): **11.8 s and 12.0 s** in the grader's two executions — 20% of the
60 s wall budget. Table generation is ~2.5 s of that; the rest is search.

## Repo size

26,293 bytes as the grader counts it (`main.ts` + this report; the
starter's `LICENSE` counts 0). Well under the 1,048,576-byte cap.

## Determinism

Two runs on the practice input produce **byte-identical** outputs
(`diff -r` clean), and the grader's two executions reproduced byte for
byte. The search is budgeted by fixed node counts, never by the clock; the
program reads no clock, no environment (other than the input/output
directory variables the kit's starter uses), and no file outside
`/bot`, `/input`, `/output`, `/tmp`.

## Robustness (fresh cubes, not the practice set)

12 random 16–18-move scrambles drawn with the kit's cube model: all 12
solved, 15–20 moves (mean 18.4), 8.8 s total. No cube hit the node budget
(max observed ~24M nodes per target; the budget is 40M).

## Known weaknesses

- **Two-phase, not optimal.** Solutions are 19–21 moves while the
  scrambles are 16–18 moves, so the optimum is ≤ 18. The search only
  considers decompositions whose phase-1 prefix is ≤ 12 moves (12 always
  suffices to reach the subgroup, but a shortest solution's canonical
  prefix can in principle be longer).
- **No opposite-face move ordering.** Opposite-face moves commute, so
  ordering them is the usual duplicate elimination — but reordering shifts
  where a solution's phase-1 prefix ends, which can push it past the
  12-move phase-1 cap and lose the solution. It is deliberately omitted
  (verified: it costs ~4 moves over the practice set); only the
  same-face restriction is used, so the search tree is larger than it
  could be.
- **Target loop cost.** Total lengths are tried from 19 upward, each a
  full phase-1 tree exploration; a harder final set costs roughly one
  extra tree exploration per extra move of minimal total. The per-target
  node budget (40M) bounds a pathological cube to a few seconds, at the
  price of answering it empty if it ever exhausts the budget (never
  observed on practice or random cubes).
- **Phase-2 IDA\* per subgroup state.** Phase 2 finds the shortest
  solution for each subgroup state it visits, but the phase-1 search
  returns the first subgroup state that yields a solution at the current
  target; minimality of the total comes from the target loop, not from
  comparing subgroup states.
