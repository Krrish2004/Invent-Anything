# IA v15: tests that run here, and tests that join their leaf

v14 made failures honest. Its acceptance and survey still needed hand work in two places, and both come down to tests:

- In the capped real run, the planner gave the only leaf the test command `node --test test/`. On Node 24, `node --test` treats `test/` as a module to run, not a directory to scan, so both builds failed with `MODULE_NOT_FOUND`. The builder said so plainly, but a leaf's test command is the planner's, so the builder could not fix it.
- The survey's strengthening brief for `InventionPlanAttempts.ts` asked for new tests. The natural place was a new colocated `InventionPlanAttempts.test.ts`, but reverify resubmits a leaf with the test files recorded at its build, so the new file could only join the leaf by resubmitting the build by hand.
- Every builder routing decision so far rests on cost alone: the small model is used up to `small_loc`, whatever its record. IA keeps per-model dollars and runs, not whether those runs passed.

## Requirements

- P1. **A node test command that scans nothing is refused.** A buildable decision whose `test_command` runs `node --test` with an argument that ends in `/` or names an existing directory is refused with a reason that says to list the test files or quote a glob. The planner brief's Workspace section says the same for the node runner. Other runners are unchanged.
- P2. **New colocated tests join their leaf.** When reverify resubmits a recorded build, a colocated test file of one of the leaf's files (`x.test.ts` beside `x.ts`, and the other test-file forms IA already recognises) that exists now but is not among the leaf's test files is added to them. When the recorded test command is the runner's command followed by the old test files, it is rebuilt with the new list; otherwise it is kept and the new file is only recorded. The leaf is rebuilt as stale.
- P3. **Strengthening briefs name the test file.** A survey brief names the colocated test path for each file with survivors and says that reverify adds a new file there to the leaf.
- P4. **Passes per model.** `.ia/costs.json` records, per builder model, how many runs passed as well as dollars and runs (`passed` beside `usd` and `runs`; old files still parse). `invent` results report the small model's pass rate when it ran.

## Acceptance

- A real `invent` run of the `wc` goal with the node runner reaches `complete` with no build failing on a directory test argument.
- A colocated test added for a surveyed leaf joins it through `reverify_invention` (with `changed_since`), and the re-survey uses it, with no hand resubmission.
- IA adopts itself no slower than v14 (147 s).
- The repo gates pass (the Grok verifier failure is accepted).
