# IA v14: honest failures and less hand work

v13 made a real run cheap ($0.19 for `wc`, against $4.04 in v12) once claude runs left the user's own setup out. Its acceptance and adoption still needed hand work that IA should do itself:

- The first acceptance attempt failed because the planner wrapper could not start (REA's `dist` was being rebuilt). IA counted that as a refusal, spent both attempts and marked the node refused, with no claude run at all.
- The second attempt hit the new $1.00 per-run cap. The limitation was the whole 2 KB claude envelope, not a sentence saying the cap was hit.
- The first self-adoption preview refused a 251-line unit that existed only because one file imported a _type_ from the other. A type-only import is erased at build time and orders nothing.
- Each version's mutation survey and reverify needed a hand-written script to find the leaves whose files changed; v13's crashed once and sent an empty list.

## Requirements

- P1. **Type-only imports do not join files.** When IA scans imports to order and group files, `import type` and `export type ... from` (and imports whose every name is marked `type`) add no edge. A cycle made only of type-only imports no longer forms one unit.
- P2. **A run that could not start is not a refusal.** When a planner or builder run ends without any claude result (no envelope and no cost: the command was missing, the wrapper failed before claude, or claude exited before answering), IA stops the run with a limitation that names the error. The node stays open, no attempt is counted against it, and a rerun continues.
- P3. **Readable cap hits.** When claude reports `error_max_budget_usd`, the wrappers print one line naming the cap (for example "claude stopped at the $1.00 per-run cap before answering"), and IA's limitation says to raise `planner.max_run_usd` or `builder.max_run_usd`. No limitation carries more than 400 characters of a run's output.
- P4. **Changed leaves by git ref.** `survey_invention_tests` and `reverify_invention` accept `changed_since` (a git ref): the leaves whose source or test files differ from that ref, or are new since it, are surveyed or reverified. An empty selection is reported as such, not as invalid input.

## Acceptance

- IA adopts itself with `InventionPlanAttempts.ts` importing `PlanSite` from `InventionPlanNode.ts` again (a type-only cycle), no slower than v13 (174 s).
- A real `invent` run with the planner command pointed at a missing program stops after one try per node with a limitation naming the error, and a rerun with the right command completes.
- A real run with a tiny `planner.max_run_usd` reports the cap in one sentence.
- The v14 survey and reverify run with `changed_since: "34a27ab34"`, without a hand-written leaf list.
- The repo gates pass (the Grok verifier failure is accepted).
