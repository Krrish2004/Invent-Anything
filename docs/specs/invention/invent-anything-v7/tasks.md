# IA v7 tasks

Each leaf follows [plan.md](plan.md). Builders write the tests first, typecheck with `npm run typecheck` (never `npx tsc`) and run the whole invention suite before reporting. At most three builders run at once.

## Wave 1: domain

- [x] Existing-software leaves in the domain (D1): `existing` on buildable decisions (package, git, tool and image sources), `pin` on builds and in the event outcome, decide request, `existingBuildOutcome`, the `existing_missing` rule, golden log `v7.jsonl`
- [x] Dry run and dependency compression (A1 C3): compression supersedes one v6 layout test (a root importing 65 files is now buildable), which now uses an uncompressible set
- [x] Test reports; batch, builder and registries config fields; command fuzz and replay fuzz test (B1 C1 A3): 20 seeds replay exactly, covering every command kind; configure now merges the given fields into the existing config instead of overwriting it. Synthetic workspaces moved to the wave 3 boundary tests

## Wave 2

- [x] Planner: request and result schemas (`would_refuse`, `dispatched`, `bill_of_materials`, `prior_art`, the dispatch request, gather `prior_art`) and ports (`pinOf`, `packageImports`, `writeBrief`, `priorArt`)
- [x] Pin adapters, existing submit and staleness (D1): lockfile (npm, pypi, crates, go, maven), apt/dnf, git (realpath-checked, own checkout), tool (exit 0 and version text), image (docker then podman); the pin digest is the interface digest, so dependents rebuild only on a pin change
- [x] Faithful previews, batched rounds, ledger cache (A1 B1 B2): the bootstrap preview assumes the proposal's leaf knowledge rather than gathering; a batched round falls back to per-leaf runs when the report is missing or the batch fails or times out; pin leaves do not block batching
- [x] Dispatch and test-first briefs (C1 C2): each leaf is tried once per call; a leaf without planned files is refused before any builder run; existing leaves are pinned without a builder run

## Wave 3

- [x] Planner: composition wires `pinOf`, `runReport` and `writeBrief`; the service gains `dispatch`

- [x] Prior art, adopt externals, bill of materials (D2): local first (declared packages, PATH, apt), registries only when listed and only the query words sent; adopt puts every external import in an "Existing software" subtree at `1.1`, ahead of the source files at `1.2`, and compresses package dependencies; the `bom` view and plan, report and HTML sections
- [x] Surfaces: `dispatch_invention` (the 18th tool) and `dispatch-invention`, texts for `existing`, `prior_art`, batching, builder, registries, `would_refuse` and `bom`, the guided workflow's prior-art and dispatch steps, the product catalog. The planner moved the replay fuzz test to the application layer (it imports `eventCommand`), as the module boundaries require
- [x] Boundary tests: existing leaves pinned by a real lockfile, a git checkout and `node --version`; dispatch with a fake builder (preview, retry on attempt 2, concurrency 2); adopt from nothing with two external packages (`would_refuse: []`, pinned, `bom`); prior art; a batched reverify on `node --test` with junit. Moved here from wave 1: the synthetic scale suite (`InventionScale.test.ts`) at 50, 200 and 512 files, about 25 s, validating every commit. These tests found:
  - **Concurrent test-first dispatch corrupted red checks.** Red checks stage files under the workspace's `.ia/`, and dispatch ran them in parallel; the call failed in 3 of 4 runs. Dispatch now sets `isolate` when `require_red` and concurrency is above 1, as reverify does.
  - **Batch flags after the test files were ignored by `node --test`.** The batched command is now `command + batch.args + tests`, which suits vitest, jest, pytest and node.
  - **Briefs named planned files only in the submit example.** The decision section now lists `Planned files` and, for an existing leaf, `Existing software: <source>; pinned, not built`.
  - **A design limit:** a composition root importing 80 scattered files cannot be compressed under 64 (only whole covered subtrees compress), so it stays undecided with a note.

## Wave 4

- [x] Docs: the new guide `invent-anything-reuse.md` (reuse before build, with an OS example), the main, growth and CI guides, and the skill references (eighteen tools)

## Acceptance

Findings from IA adopting its own 166 files:

1. **The preview worked as designed.** It listed every refusal (8 untested leaves and 1 oversized leaf) before `apply` wrote anything, and the bill of materials named IA's 5 real dependencies (zod, incur, pino, write-file-atomic, smol-toml). The acceptance script now stops when the preview reports anything.
2. **A type-only import cycle made one 296-line unit.** `InventionExistingBuild.ts` imported the probe type from `InventionBuildChanges.ts`, which imports functions back from it. The layout correctly keeps a cycle in one leaf, and together the two files passed the spill limit. `InventionExistingBuild.ts` now depends only on `Pick<InventionExistingPorts, "pinOf">`.
3. **Helpers tested through their wrapper had no tests.** Seven new helper modules (pin support, lockfile and system pins, local and remote prior art, the package index, the dispatch leaf) are tested only through their facades, which is common in real code and was hit in v6 too. Discovery now falls back, for a file with no tests of its own, to the tests of the files importing it, up to two hops (`discoverTestsThroughImporters`). Adopt and submit-time resolution both use it, and the mutation survey still checks that those tests catch changes.
4. **Batching made the run slower, not faster.** Run 2 completed (159 of 159 leaves, 142 batched, 5 pinned, verify ok) but took 672 s against v6's 243 s. A batched round held at most `concurrency` (2) leaves, so batching swapped two parallel runs for one sequential run, and each `npx vitest run` pays about 5 s of start-up. With `batch` configured, a reverify round now takes up to 24 ready leaves (`BATCH_ROUND_LEAVES`) into one run. Covered leaves submit together, and everything that still starts a test process (a leaf the report lacks, an exclusive command, a red check) runs through a pool of `concurrency`. A round also batches whichever members it can, instead of giving up when one member is exclusive or has unknown tests.
5. **Wide rounds were still slower (533 s); the event log showed why.** There were 32 rounds, set by the depth of the import graph. About 332 s went to test runs and about 154 s to overhead between rounds. That overhead came from every member and every submission re-listing all test files (about 3,700 in this repo) and re-scanning their imports, so reverify now memoizes the test listing and import scans for one call (`memoizedScans`; test files do not change while reverify rebuilds). The run time came from this repo's runner: `npx vitest run` starts all of its vitest projects, about 7–23 s even for one leaf, while the fast per-leaf runner (`npm run test:local`) is a wrapper that refuses reporter flags. `test_runner.batch` gains an optional `command` used only for the batched run, so single leaves keep the fast wrapper and rounds run vitest directly, limited to the projects IA's tests live in. To keep the reverify file under the limit, its submission helpers moved to `InventionReverifySubmission.ts`.
6. **After the memo and `batch.command`: 344 s, with the overhead gone** (the 317 s build span is nearly all test-run time). What remained was the 32 rounds each waiting for its own batched run. Within a reverify nothing changes the workspace, so test outcomes do not depend on build order: reverify now runs ONE batch for every pending leaf before the first round (`prerunBatch`), and the rounds submit from those cached outcomes. Only leaves the cache lacks run a new batch. `InventionRoundPlan.ts` holds the round width, pool and batching check, keeping the batch file under the limit.
7. **The first prerun covered only ready leaves (329 s).** Its scope was reverify's queue, which holds only leaves that are ready now. Leaves still waiting on upstream rounds were left out, so later rounds ran fresh batches. The prerun now also takes every waiting buildable leaf the call may rebuild. A unit test with a never-built chain (1.2 waiting on 1.1) needs exactly one batched run.
8. **Run 6: 153 s, all 161 leaves complete** (v6: 243 s for 125 leaves). One 46 s prerun covered 147 leaves, but about 88 s of the 97 s build span was 9 boundary-tested leaves running `test:focused` one at a time, each rebuilding `dist`. A combined run needs no report to be useful: when one run of all their test files passes, every file passed, and otherwise each leaf falls back to its own run. Exclusive means "not beside another run", which one combined run respects. The prerun now also runs the exclusive members together, once per runner prefix. The member logic moved to `InventionBatchMembers.ts`.

- [x] IA adopts its own files from nothing: every external import (zod, incur, the MCP SDK, write-file-atomic and others) becomes a pinned `existing` leaf with a bill of materials; the preview reports `would_refuse: []`; batched runs finish in under half of v6's 243 s. Run 7: one `adopt_invention` call on an empty workspace bootstrapped IA's 167 files into 323 nodes (162 leaves, depth 14) and built all of them to `complete` in **109 s** (v6: 243 s for 125 leaves). Of the builds, 157 came from batched runs and 5 are existing leaves pinned from `package-lock.json` (incur, pino, smol-toml, write-file-atomic, zod; zod has 32 dependents). The preview reported `would_refuse: []`, `verify_invention` was ok with JUnit (163 tests, 0 failures), and the HTML page carries the bill of materials and no script. The times across the seven runs were 672, 533, 344, 329, 153 and 109 s, as the findings above explain.
- [x] `dispatch-invention` builds a small synthetic invention with a fake builder: `tests/boundary/invention/inventionV7More.test.ts` covers the preview, two leaves at concurrency 1 and 2, a retry on attempt 2, two test-first leaves at concurrency 2, and a refusal without a builder config
- [x] Mutation survey of the v7 leaves: 79 leaves owning v7's new or changed files, run in four chunks in sandbox copies. 71 passed and 8 were weak:
  - documentation example inputs in the configure, decide and dispatch texts;
  - the bill of materials' dependents rule and id order;
  - the gather-upstream lookup;
  - error branches in the brief writer and build-file reader;
  - fallbacks in the package index;
  - error and timeout detection in pin support.

  Two builders added tests only, all in recorded test files except a new `InventionGatherUpstream.test.ts`, which a resubmit made IA record. Reverify rebuilt the 27 leaves the changes made stale. The remaining survivors are judged equivalent or harmless: an 8 MiB buffer cap, error-shape clauses whose cause is always an object, and a comparator whose equal case never arises for binary ids.

  The builders also found a real flaw: **the survey counted a failing test as a kill.** While one of their tests was broken, the survey reported 6 of 6. `survey_invention_tests` now first runs each node's recorded tests on the unmodified files; a node already failing gets no score, `weak: true` and a line in `limitations`. A confirmation survey of the eight strengthened leaves scored 0.67–1.00 with every baseline passing.

- [x] Repo gates: typecheck, lint and typed lint (0 errors; a test `describe` grown to 151 lines was split), `oxfmt --check .`, knip (after fixing `localeCompare`, NUL-joined keys, two unused exports and the `dpkg-query` binary) and knip:production, docs check, test discovery, module boundaries, architecture guards, every invention boundary test (27 files, 104 tests) and the full source suite (1694 files, 30822 tests). IA rebuilt the stale leaves through reverify, and `verify_invention` reports ok (JUnit 163 tests, 0 failures)
- [x] Commit and push to `main` on the private remote: `7762afb16`
