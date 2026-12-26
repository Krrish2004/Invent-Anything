# IA v6 tasks

Each leaf follows [plan.md](plan.md). Builders write the tests first, typecheck with `npm run typecheck` (never `npx tsc`) and run the whole invention suite before reporting. At most three builders run at once.

## Wave 1: domain

- [x] Golden logs, tidy selection, proposal splits as integration none (Z4 Z3 Z1): four logs (basic, reshape, growth, v5) replay to fixed ledgers; proposal splits without a file of their own are `none`
- [x] Runner inference and impact (Z2 Z5)
- [x] HTML explorer and mount (Z7 Z8): self-contained page with no scripts; subtree digest over sorted build file digests

## Wave 2

- [x] Planner: the golden-log builder found that logged build outcomes could not carry `reused_from` (latent since v4) nor more than 64 test files (latent since v5), so a reuse build or a large discovered test list would make the event log unreadable. The log's outcome schema is now picked from the ledger's build schema, so the two cannot drift, and a v6 golden log covers reuse, mount and 100 test files (the other logs are byte-identical after regenerating). Also: adopt bootstrap fields (`name`, `goal`, 512 files), configure and tidy requests, inspect `since` and views impact/html/digest, result fields, ports `runnerFacts`, `changedSince`, `writeConfig`

- [x] Bootstrap adopt and tidy workflow (Z1 Z3): bootstrap applies only the proposal's structure, then gathers and decides every leaf from source with its discovered tests; tidy commits one integration decide per split
- [x] Configure workflow, runner facts, git changed files, impact view (Z2 Z5): configure works before any invention exists (planner change: returns only config and reasons)
- [x] Mount check, HTML and digest views (Z8 Z7): mount refused on a changed pin, an incomplete subtree, or a file changed on disk

## Wave 3

- [x] Planner: service `configure` and `tidy`; composition wires runner facts, changed files and the config writer

- [x] Service, composition and surfaces (configure, tidy, views, watch CLI) (Z6): 17 tools, inspect `--since`, `watch-invention` debounces, runs one reverify at a time and exits 0 on a signal
- [x] Docs: growth guide (adopt from nothing, configure, tidy, golden logs, impact, views, mount, watch), CI guide
- [x] Boundary tests: 17 invention boundary files, 60 tests, including the watch process test

## Acceptance

Findings from IA adopting its own 137 files, each fixed with a test that fails on the old code:

1. **The layout chained instead of bisecting.** The cut cost added whole crossing edges to a balance term of at most 1, so when most files import earlier ones it peeled one file off per level. The tree reached the depth cap, and the last leaf's goal listed every path left (over 4000 characters). The cut now takes the fewest crossing edges among cuts that leave each side 25–75% of the lines, and falls back to the median unit when the depth budget runs short, which provably fits under the cap of 24. Goals name only as many paths as fit.
2. **Oversized files were dropped without a word.** A single file over 120 lines was proposed as an undecided "Split" leaf, never adopted and never reported. Under the spill rule, one file up to 240 lines is now a buildable leaf with a 120-line estimate. A file over that, a leaf needing more than 64 dependencies, or a group of more than 64 files stays undecided with a note in `limitations`, and the build is skipped because building waits for every node to be decided.
3. **The caps were too tight for a composition root.** `InventionService.ts` imports more than 16 leaves. `depends_on` (split and buildable), the planned `files` of a decision, and `upstream_build_ids` (two children plus every dependency) now allow 64, 64 and 66. These come from `INVENTION_MAX_DEPENDENCIES` and `INVENTION_MAX_LEAF_FILES`, and the `depend` rule uses the same constant. Raising a maximum keeps every old ledger and log valid.
4. **An invalid ledger was written.** Both failures above wrote a ledger that broke its own schema, and only the next read caught it. `commitLedger`, the one place that writes a ledger, now validates first and refuses with nothing written or logged. This also exposed an invalid build in a unit-test fixture.
5. Split `inventionResults.ts` (247 non-blank lines, over the 240-line spill limit) into `inventionMaintenanceResults.ts`.
6. **One refusal stopped every build.** Reverify ends at the first failing round, so one leaf without tests left 22 other leaves unbuilt. `reverify_invention` gains `keep_going` (default false, so existing calls behave as before): a failed node and its dependents are set aside, the rest keep building, and every failure is listed. Adopt turns it on.
7. **An unknown probe crashed gather.** The only IA file without a unit test, `src/composition/inventionEvidence.ts`, got `tests/composition/inventionEvidence.test.ts`. The test found that a probe name REA does not know threw a `TypeError` out of `analyzeInventionTarget`, although the code's own comment said it fails as a probe. It now becomes a failure entry.
8. **Test helpers were run as tests.** Discovery counted any file under `tests/`, `test/` or `__tests__/` as a test, so `tests/fixtures/invention/golden/generate.ts`, which imports `inventionLedger.ts`, went into that leaf's test command, and the runner refused it. Since almost every leaf depends on the ledger, `keep_going` set them all aside. A test file is now what its runner finds by default: test name patterns, code under `__tests__/` (jest), JavaScript directly in `test/` (mocha), Rust directly in `tests/` (cargo). Recorded builds keep their explicit test files, so no logged command changes meaning.
9. **Two IA files had no direct test.** `InventionAdoptLeaves.ts` and `src/cli/inventionAgentCommands.ts` were only exercised through other modules, so discovery found nothing for them. They now have `InventionAdoptLeaves.test.ts` (placement, ports, test grouping, drafting, layout, failure naming) and `tests/boundary/cli/inventionAgentCommandsCli.test.ts` (gather, claim refusal, catalog search and publish, a malformed request).
10. **Some runners cannot run twice at once.** This repo's `test:focused` takes an artifacts lock and exits at once if another holds it. At concurrency 2, two sibling CLI leaves started it together and one failed. The runner config gains `exclusive: "focused" | "all"`, and builds whose command belongs to an exclusive runner run their verify phase (red check, mutation check, tests) one at a time in a per-workspace lane. Commits and other builds stay concurrent.

- [x] IA adopts itself from nothing; verify ok with JUnit; configure detect preview; tidy on the archived v4 ledger; impact and HTML views: one `adopt_invention` call on an empty workspace bootstrapped IA's 136 source files into 249 nodes (125 leaves, depth 12) and built all of them to `complete` in 243 s at concurrency 2. `verify_invention` reported ok with JUnit (126 tests, 0 failures), detection previewed `npx vitest run`, and tidy switched all 79 glue-free splits of the archived v4 ledger in one call (none left). The impact view since HEAD lists 123 files, 48 changed nodes and 63 interface dependents; the HTML page is 312 KB with no script. The run took eight attempts, and the findings above are what the first seven found.
- [x] Mutation survey of the v6 leaves: 48 leaves owning v6's new or changed files, in sandbox copies. 40 passed and 8 were weak. Three builders added tests only:
  - exact limits: the 64-hex evidence id, 4000-character texts, a 200-character ref, the 3800-character goal budget;
  - flags and error paths: bundle replacement, git stderr in messages, the watch loop's busy and queued re-run, the watcher error ending the loop;
  - exact layout titles and cuts, and reverify capped at 500 per call;
  - a new `tests/boundary/cli/inventionWatchCommand.test.ts`.

  Reverify rebuilt the 14 leaves those tests made stale, then the watch-command leaf was resubmitted so discovery records its new test. The remaining survivors are equivalent or harmless:
  - `crossing = diff[0]` → `diff[1]` shifts every cut's cost by the same constant;
  - `depth` is never read by a source gather;
  - a 64 MiB buffer cap;
  - a non-object failure branch that real REA failures never reach (module mocks are banned by lint).

- [x] Repo gates: typecheck, lint (with module boundaries), typed lint (no IA findings), `oxfmt --check .`, knip (the golden generator is a knip entry) and knip:production, docs check, test discovery (3659 files), architecture guards, every invention boundary test (22 files, 89 tests), and the full source suite (1667 files, 30568 tests). After the test changes, IA rebuilt 14 stale leaves through reverify and `verify_invention` reports ok (JUnit 126 tests, 0 failures)
- [x] Commit and push to `main` on the private remote: `dccd07b97`
