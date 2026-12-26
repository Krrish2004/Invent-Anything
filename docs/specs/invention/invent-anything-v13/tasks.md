# IA v13 tasks

Each leaf follows the spec. Builders write the tests first, typecheck with `npm run typecheck` and run the whole invention suite before reporting. At most three builders run at once.

## Wave 1

- [x] Spend by kind (P1)
- [x] Dollar cap per run (P2): `planner.max_run_usd` and `builder.max_run_usd` passed as `--max-budget-usd`; a run that hits it is a refusal or a failed attempt
- [x] Smaller planner for deep nodes (P3): `planner.small_model`, `planner.small_depth`, retry with the normal model, model on the planned entry
- [x] Per-model builder costs (P4)

- [x] Isolation without an API key (P5, found during acceptance): the second acceptance attempt planned nothing because the $1.00 per-run cap was below the cost of a sonnet planner's first turn ($1.09, 272,025 context tokens written to the cache): every run loaded the user's own Claude Code setup. `bareFlags` now returns `--safe-mode` when there is no `ANTHROPIC_API_KEY` (`--bare` when there is one); a probe showed 265,045 vs 2,466 starting tokens for the same haiku reply ($0.27 vs $0.0005). The guide, the skill references and the dispatch tool text say so

## Wave 2

- [x] Surfaces and docs: the invent guide ("Cheaper planning", `spend_by_kind`, `spend_by_model`, per-run caps, per-model costs and the builder estimate), the main guide, the skill references (three identical copies each) and the configure, plan and dispatch tool texts. Documented beyond the spec: a deep node gets `attempts` tries with the small model and then one with the normal model; a mixed batch is priced at the normal model; only invent results carry `spend_by_kind`
- [x] Boundary tests: `spend_by_kind` adds up and matches per-kind runs; the root planned with the normal model and deeper nodes with haiku; a haiku refusal retried with the normal model and counted in `attempts`; `--max-budget-usd` on every planner and builder run; `builder_by_model.haiku` in `.ia/costs.json` and `spend_by_model` on dispatched entries. All 27 invention boundary files pass (127 tests)

## Acceptance

- [x] Real invent with a small planner model spends less on planning than v12 ($3.22) and completes. Two attempts failed first: one because a builder rebuilt dist mid-run, one because the $1.00 per-run cap was below a sonnet planner's first turn without isolation (see P5). With `--safe-mode`, planner haiku from depth 2 (`max_run_usd` 1.0) and builder haiku up to 60 lines (`max_run_usd` 1.5): `complete`, verify ok, 130 s, **$0.19 in all** (v12: $4.04). Planning $0.069 over 5 runs (v12: $3.22): the root on sonnet $0.058, four deeper nodes on haiku at $0.002 to $0.003 each. Building $0.124: two haiku leaves at $0.0035 and $0.0024, one leaf above the small size on sonnet at $0.12. `spend_by_kind` adds up; `.ia/costs.json` has `builder_by_model` for haiku and sonnet. The built `bin/wc.js` prints the same counts as the system `wc`, and its 18 tests pass
- [x] Self-adoption regression. The first preview refused one leaf: `InventionPlanAttempts.ts` imported the `PlanSite` type from `InventionPlanNode.ts`, which imports `attemptsFor` back, so the two formed one 251-line unit. `attemptsFor` now takes its own `AttemptSite` type. (A type-only import is erased at build time; counting it as a dependency edge is a candidate for v14). Rerun: 423 nodes, 212 leaves (207 adopted, 5 pinned builds), all 212 builds pass, verify ok, 213 JUnit tests with 0 failures, **174 s (v12: 174 s)**
- [x] Mutation survey of the v13 leaves: 27 leaves covering all 30 changed source files, 900 s. Two were weak at 3/6: `inventionMaintenanceResults` (the echoed `small_depth` bound and the unconfirmed-mutant `file` and `operator` bounds) and `InventionInventCosts` (`loadCosts` and the history-problem note had no direct test). Tests added; both re-surveyed at 6/6. `InventionStorePorts.ts` has no mutants (interfaces only)
- [x] Repo gates: typecheck, lint, lint:typed, knip, knip:production, docs:check, test discovery, module boundaries, architecture guards and oxfmt pass; `test:fast` passes (1740 files, 31243 tests); `verify_invention` reports ok and the tree is complete (423 nodes). The full boundary suite passes (17553 tests) except the accepted Grok verifier and `clientProfileLifecycle` "selected client profiles" (client setup, not IA), which hit its 30-second limit under load and passes alone in 27.0 s
- [x] Commit and push to `main` on the private remote (`34a27ab34`)
