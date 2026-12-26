# IA v16: route by track record, and keep reverify linear

v15 made runs cheap and their tests honest. The `wc` run cost $0.096: haiku built all four leaves on the first attempt (4/4), but only because every leaf happened to be planned at or below `small_loc` (60). In v13 one leaf above that size went to sonnet for $0.12, more than the whole v15 run. IA now records passes per builder model, yet still routes by size alone.

Planning is the larger share now ($0.079 of $0.096), and most of it is the root on the normal model ($0.05); the six deeper nodes on haiku cost about $0.004 each and none was refused.

The first v15 self-adoption took 299 s instead of 147 s: reverify rescanned the whole ledger once per leaf. Only the self-adoption timing caught it.

## Requirements

- P1. **Builder routing by track record.** With at least 5 recorded runs of the builder's `small_model` in `.ia/costs.json` and a pass rate of at least 80%, a leaf up to twice `small_loc` (at most 120) starts on the small model; below 50%, only leaves up to half of `small_loc` do. A failed small attempt is still retried with the normal model. Results report the size limit used and why (`small_loc_used`, with the runs and passes it rests on).
- P2. **Planner record per model.** `.ia/costs.json` records planner runs and decided runs per model (`planner_by_model`, old files still parse). With at least 5 recorded runs of `planner.small_model` and at least 90% decided, the small model also plans nodes one level shallower than `small_depth` (never the root); below 60%, one level deeper. Results report the depth used and why.
- P3. **Reverify stays linear.** A unit-level scale test builds a 600-leaf ledger and a 3,000-file test listing and checks that reverify's stale computation plus one submission per leaf finishes within a fixed budget, so a per-leaf full scan fails a test instead of only slowing self-adoption.

- P4. **Test commands that cannot run are refused (found during acceptance).** In the two acceptance runs every failed build was a planner mistake in the decision: `test_command: ["test/count.test.js"]` (a test file, not a runner; spawn EACCES) and `["npm test -- test/cli.test.js"]` (a whole command in one argv element; spawn ENOENT). A new buildable or split decision is refused when its test command's first element contains whitespace (say to split it into argv) or is itself a test file (say to start with the runner). Stored ledgers still parse.
- P5. **Decision faults go straight to replanning (found during acceptance).** A build refused because of the decision — its test command did not run, or a file imports another leaf's file that is not upstream — cannot be fixed by another builder attempt, yet IA retried each on the normal model ($0.13 to $0.14 each). Such a refusal now ends the leaf's attempts at once, and invent reopens the node for the planner with the refusal as the reason. The depth reason no longer claims a shallower depth when the depth stays at its floor of 2.

## Acceptance

- A real `wc` run in a workspace whose `.ia/costs.json` carries the v15 run's history routes leaves above 60 lines to haiku first, reaches `complete`, and costs no more than v15 ($0.096) for the same goal.
- IA adopts itself no slower than v15 (146 s).
- The repo gates pass (the Grok verifier failure is accepted).
