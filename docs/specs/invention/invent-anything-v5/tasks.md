# IA v5 tasks

Each leaf follows [plan.md](plan.md). Builders write the tests first, typecheck with `npm run typecheck` (never `npx tsc`) and run the whole invention suite before reporting. At most three builders run at once.

## Wave 1: domain

- [x] Integration none and derived stamps (Y3): a `none` split completes with its children and never goes stale; its derived stamp is the max of its upstream stamps (the plan's null-if-any rule would have frozen it on an atomic child)
- [x] Test discovery, limits and plan export (Y2 Y6): builds record up to 2048 test files; `test_command` is optional and resolved from the runner config
- [x] Smarter mutants, ignore list and decisions from source (Y8 Y1): call removal, if/while negation, return to empty; ignored survivors leave the score

## Wave 2

- [x] Planner: build workflow requires a resolved `test_command`; ports `readConfig` and `listTests`; reverify `concurrency` and `include_unbuilt`, gather `depth`, verify `report`, adopt request, `plan` view, `adopted`/`junit`/`plan` results

- [x] Runner config, test listing and parallel reverify (Y2 Y4): `.ia/config.json` runner; tests resolved for an omitted `test_command`; a barrier test proves concurrent rebuilds; `none` splits skipped
- [x] Deeper gather and JUnit verify (Y5 Y7): gather follows REA's next probes up to `depth` (at most 8), failed probes become gaps; `verify` emits JUnit XML

## Wave 3

- [x] Plan view wired into inspect (planner)

- [x] Adopt workflow (Y1): extend, gather from source, decide from source, then reverify with `include_unbuilt` until complete; preview writes nothing
- [x] Service, composition and surfaces (adopt tool, new options and views): 15 tools; every new option and view in the texts with examples checked against the schemas
- [x] Docs, including the CI recipe (Y7): new `invent-anything-ci.md` registered in the docs index and site nav; it states that `.ia/` must be committed for CI to verify it
- [x] Boundary tests: `inventionV5` and `inventionV5More`, 8 cases over the real engine. They found two bugs, both fixed with unit tests: `require_mutation.ignore` (and the survey's `ignore`) were accepted but never applied; and test discovery ignored the files the build itself submits

## Acceptance

- [x] First acceptance run: `adopt-invention` placed all 12 v5 files and drafted their knowledge and decisions from source (tests found for 11), then IA's own `upstream_changed` guard refused a rebuild. The 79 splits switched to `integration: "none"` still held their old builds, whose recorded test files had since changed, so file-change detection reported them as changed although their status ignores builds. Fixed: file-change detection skips `none` splits (their children's files are checked through every upstream closure). The run restarted from the v4 ledger
- [x] Second run: adoption rebuilt 64 nodes in 74 seconds (the comparable v4 rebuilds took about half an hour), then stopped on two real findings. (1) `InventionTargetExploration.ts` had no test of its own (only indirect coverage through the gather workflow), so IA could not discover one and refused; it now has 5. (2) `verify` reported that the event log no longer replays: v5 changed what an already-logged `insert` does (inserted splits became `integration: "none"`), so old inserts replayed differently and a v4 build of such a split was refused. Fixed by versioning the command: `insert` logs an optional `integration`, absent means the old behavior, and new inserts log `"none"`. All archived logs (v2 416, v3 504, v4 686 events) replay exactly under the v5 code. The run restarted from the v4 ledger
- [x] Third run, on the v4 ledger: switch the glue-free splits to `integration: "none"`, adopt the v5 files with `adopt_invention`, reverify in parallel, `verify_invention` ok with JUnit, export the plan view. Result: 79 splits switched; one `adopt-invention` call adopted all 12 files (a test discovered for each) and rebuilt 80 nodes in 149 s with concurrency 2, all passing, none remaining; `verify-invention` exits 0 with ok and no problems (202 JUnit cases, 0 failures); the plan exports 3,303 lines; root complete at 213 nodes
- [x] Mutation survey of the v5 leaves: `survey-invention-tests` with `isolate` on the 12 adopted leaves; none weak, 58 of 68 mutants killed
- [x] Gate cleanups, rebuilt with IA's own `reverify-invention` (concurrency 2): lint caught a test block over 150 lines in the Events test (split); typed lint caught a string spread in Mutants (an explicit array now); architecture guards caught hand-built NUL composite keys in test discovery (now the repo's `compositeKey`). `verify-invention` ok after each
- [x] Repo gates: `test:fast` 1,649 files / 30,414 tests; invention suite 1,139 tests; 23 focused boundary files / 144 tests; check:fast, oxfmt, knip, knip:production, lint:typed (no invention warnings), docs:check, test discovery (3,636 files), module boundaries and architecture guards all clean
- [x] Commit and push to `main` on the private remote: `c40372183`
