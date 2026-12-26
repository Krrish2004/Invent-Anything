# IA v8 tasks

Each leaf follows the spec. Builders write the tests first, typecheck with `npm run typecheck` (never `npx tsc`) and run the whole invention suite before reporting. At most three builders run at once.

## Wave 1: domain and adapters

- [x] Node test commands (E1): `test_command` on buildable and split decisions, used by test resolution before the runner; decide request, replay, golden log `v8.jsonl`
- [x] Output expectations (E2): pure matcher, process adapter that stops the process tree, `invention-expect` CLI
- [x] File sources (E3) and the survey journal (G1 domain): `file` source and its pin adapter; `.ia/survey.jsonl` journal file adapter

## Wave 2

- [x] Claude builder preset and builder logs (F1 F2): `claude -p` with `--permission-mode acceptEdits`, the tools limited to Read, Write, Edit, Glob, Grep and test-runner Bash, and never a flag that skips permissions; one log per attempt
- [x] Resumable, parallel survey (G1): one journal row per node; resume keeps rows for the current build; one sandbox per worker, always disposed
- [x] Progress events (G2): reverify, adopt, survey and dispatch emit events; `--progress` writes JSON lines to stderr. MCP progress notifications are not wired

## Wave 3

- [x] Planner: composition wires the survey journal, the build log writer and the builder preset; the survey request moved to `inventionSurveyRequests.ts` (`resume`, `concurrency`); the progress type and the context callback

- [x] Surfaces and docs: tool texts for every v8 field (tested), the new guide `invent-anything-systems.md`, the CI guide, and the skill references (identical copies)
- [x] Boundary tests: an expect-tested server (no stray process after pass or fail); a firmware file pinned by sha256 (a changed byte gives stale, then `existing_missing`); the claude preset through a fake `claude` (argv has `-p`, `--model sonnet`, `--permission-mode acceptEdits`, and no permission-skipping flag; one log per attempt); survey journal and resume

## Acceptance

- [x] Self-adoption from nothing, no slower than v7: the first run's preview stopped before anything was written because `InventionService.ts` had grown to 241 lines (the v7 dry run doing its job); exporting the dispatch request through the request barrel brought it to 240. The rerun built IA's 192 files into 359 nodes (180 leaves; 175 batched, 5 pinned) to `complete` in 116 s, with 385 progress events and verify ok (JUnit 181 tests, 0 failures). That is 0.64 s per leaf against v7's 0.67 s: 7 s more in total, for 11% more leaves
- [x] Survey interrupted and resumed: the survey of the 54 v8 leaves ran at `concurrency: 2` in sandboxes and was killed on purpose after 15 rows. With `resume: true` it reported those 15 as `resumed` and surveyed only the rest
- [x] System demo (an expect-tested program; the QEMU boot moves to v9): see the next item, whose leaf is a server whose node test is an `invention-expect` check
- [x] Dispatch with the claude preset: in a fresh workspace, a one-leaf invention ("pulse", a tiny HTTP server) with `builder: { preset: "claude", model: "sonnet" }`. A real `claude -p` wrote `src/server.mjs` (13 lines, `node:http`, prints `ready on <port>`) on attempt 1 in 77 s, and the node's `invention-expect` test passed; the invention reached `complete` with the log at `.ia/builds/1/attempt-1.log`. The log shows the brief told the builder to call `submit_invention_build`, which a dispatched builder cannot; v9 should give dispatched builders a brief that says IA submits
- [x] Mutation survey of the v8 leaves: the interrupted-and-resumed run covered all 54 leaves (15 resumed, 39 surveyed), and 8 were weak (error branches and exact limits in the builder command, adopt runner, build log, config file, the expect run and its CLI, the service's progress option, and a v8 decide example). Two builders added tests only, all in recorded test files, including a real SIGKILL-after-grace test for a program that ignores SIGTERM. Reverify rebuilt 25 leaves. A `resume: true` survey over all 54 then reused 35 rows from the journal and re-surveyed exactly the 19 rebuilt leaves (19 new rows): **54 of 54 strong, 0 weak**. The remaining survivors are judged equivalent or harmless: a 1 ms grace constant, EPERM reachable only as root, an index that is never 0, a refine returning `undefined` for false, and an unreachable fallback
- [x] Repo gates: typecheck, lint and typed lint, knip (after using an exported type that was unused) and knip:production, `oxfmt --check .`, docs check, test discovery (3708 files), module boundaries, architecture guards, every invention boundary test (31 files, 126 tests) and the full source suite (1707 files, 30923 tests). IA rebuilt the stale leaves through reverify, and `verify_invention` reports ok (JUnit 181 tests, 0 failures)
- [x] Commit and push to `main` on the private remote: `fd0c8dfee`

## Found for v9

- Dispatched builders get a brief written for MCP agents (it says to call `submit_invention_build`); a dispatch brief should say IA submits and the builder only writes files and tests.
- `InventionService.ts` is at the 240-line limit; split the maintenance tools into their own service.
- MCP progress notifications for long tools (`--progress` covers the CLI only).
- The claude builder picks up the user's own Claude Code plugins (a language-server warning shows in the log); the preset could isolate the builder from user settings.
- The QEMU boot demo (deferred from v8 by the user's choice).
