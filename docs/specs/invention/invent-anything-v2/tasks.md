# Tasks

Each task is one node of the [plan](plan.md)'s tree. A node is done when its tests pass, its files hold at most 120 non-blank lines, the whole invention suite and `tsc` are clean, and the planner has re-run those checks. Waves group nodes whose dependencies are complete. Nodes in the same wave are built in parallel.

## Wave 1: independent leaves

Crashes interrupted this wave twice. The kernel logs show the cause: every builder ran `npx tsc` without the repo's limits, using 7–9 GB each. Several running at once exhausted RAM, and systemd-oomd killed the terminal and GNOME Shell. The machine itself never rebooted. Builders now typecheck only through `npm run typecheck` (bounded, measured at 1.45 GB peak), and at most 3 builders run at once.

- [x] 1.1.1.1.1.1.1.2 Rule vocabulary (NEW, 38 lines) and Model slimmed (CHANGED, 116 to 91 lines)
- [x] 1.1.1.1.1.1.1.1.1 Ledger schema: evidence_id, prior_art, measure, base_commit (V6, V14, V9): 116 lines
- [x] 1.1.1.1.1.1.2.1.2.1.2.1 Renumber (NEW, V8): 37 lines
- [x] 1.1.1.1.2.1.1 Directory trie (NEW, V7): 55 lines
- [x] 1.1.1.1.1.2.2.1.1.1.1 Root verdict (NEW, V12): 50 lines
- [x] 1.1.1.1.1.2.2.1.1.1.2 Size advice (NEW, V10): 50 lines; the test fixture fixed to pass explicit statuses
- [x] 1.1.1.1.1.2.2.2.1 Diagram (NEW, V13): 68 lines
- [x] 1.1.1.1.1.2.2.1.2.1 Change detection: optional probe methods (CHANGED): 82 lines
- [x] 1.1.1.1.1.1.2 Rules: build and decide guidance text (CHANGED, V4, V8)
- [x] 1.1.2.1.2.1 Ledger lock (NEW, V3): 111 lines, 7 tests
- [x] 1.1.2.2.2.1.1 Import scan (NEW, V1): 79 lines, 5 tests; red step skipped, so three deliberate breakages were tried and all three caught
- [x] 1.1.2.2.2.1.2 Source scan (NEW, V7): 73 lines, 5 tests
- [x] 1.1.2.2.2.2.1 Red check (NEW, V2): 120 lines, 11 tests
- [x] 1.1.2.2.2.2.2 Git diff (NEW, V9): 120 lines, 11 tests; one deliberate breakage caught, one equivalent to the original and harmless

## Wave 2: schemas and rules over wave 1

- [x] 1.1.1.1.1.2.1.1.1 Requests reopened into Request fields (40 lines), Decide request (95, with `decisionInputOf`), Build requests (57), Start requests (40) and a 3-line re-export glue (CHANGED and NEW). App fixtures updated for the new defaulted fields
- [x] 1.1.1.1.1.1.2.1.2.1.2.2 Regroup rule (NEW, 92 lines), Regroup split and Decision dispatch (CHANGED, 46 lines, V8): 37 tests
- [x] 1.1.1.1.1.1.2.2.2.2 Import audit (NEW, 31 lines) and Build rules re-export (CHANGED, V1)
- [x] 1.1.1.1.1.2.2.2.2 Brief: sections (96), rules (41), glue (59) (NEW, V4); reviewed on a real ledger; import rule added, test command made generic
- [x] 1.1.1.1.1.2.1.1.2.1 Results: verdict, advice, brief, diagram, events, proposal, estimate_ratio, needs_resolution (CHANGED): 105 lines; Progress (CHANGED, 54 lines) counts needs_resolution and reports estimate_ratio

## Wave 3

- [x] 1.1.1.1.1.2.1.1.2.2 Events (NEW, V11): 99 lines, 8 tests; two deliberate breakages, both caught
- [x] 1.1.1.1.2.1.2 Binary layout (114) and 1.1.1.1.2.1 Proposal shape (9) (NEW, V7): 16 tests
- [x] 1.1.1.1.1.2.2.1.1.2.1 Progress (done with Results) and 1.1.1.1.1.2.2.1.1 Projection (CHANGED, V10, V12): 48 lines, verdict on every result, advice when calibrated

## Wave 4

- [x] 1.1.1.1.2.2 Proposal apply (NEW, V7): 89 lines, 5 tests
- [x] 1.1.2.1.2.2 Event log (NEW, V11): 78 lines, 6 tests
- [x] 1.1.1.1.1.2.2.1.2 Build verification (CHANGED, 90 lines) plus a NEW leaf, Build checks (89 lines, 10 tests): edits, import audit, red check (V1, V2, V9)
- [x] 1.1.1.1.1.2.2 Workflow steps: brief, diagram and history views (CHANGED, V4, V11, V13): 102 lines, 14 tests
- [x] 1.1.1.1.1.2 Workflow parts: optional store methods and `exclusive` (CHANGED, V3, V11): 113 lines, 15 tests

## Wave 5

- [x] 1.1.1.2.1.1 Ledger commits: lock, stale revision, events, commitCommands (CHANGED, V3, V11): 171 lines on first build, so split into Event entries (NEW, 81) and Ledger commits (113)
- [x] 1.1.1.2.1.2 Start commit (NEW, V9, V11): 70 lines, records base_commit and the start event
- [x] 1.1.1.2.2.2.1 Evidence check (NEW, V6): 52 lines, 5 tests, uses REA's authenticated bundle reader

## Wave 6

- [x] 1.1.1.2.2.1.1 Build submission (CHANGED, V2, V3, V9, V11): 94 lines after the split; exclusive, stale_revision, new fields passed through
- [x] 1.1.1.2.2.1.2 Inspect workflow (NEW): 53 lines, split out of Build submission at 136 lines; history view reads the event log
- [x] 1.1.1.2.2.2.2 Proposal workflow (NEW, V7): 83 lines; dry run writes nothing, apply commits under exclusive

## Wave 7

- [x] 1.1.1 Service core: evidence, regroup, propose, start (CHANGED): 100 lines; knowledge intake moved to Evidence check, `decisionInputOf` maps regroup
- [x] 1.1 Engine: full store and probe, plus boundary tests for red, import audit, events, concurrency and brownfield (CHANGED): 50 lines; reads restore an interrupted red check first; the lock's nested Result is flattened. `inventionEngineChecks` (5 cases), `inventionBrownfield` (2), `process/inventionConcurrency` (2, 3 of 3 runs green)

## Wave 8: surfaces

- [x] Tool texts: all v2 features and V16 three questions; propose text split into its own leaf at 122 lines (NEW, 18 lines)
- [x] Workflow contracts (propose_invention_tree), MCP registration, CLI commands (CHANGED, V5, V7): 6 tools; inspect has 6 views and `--limit`
- [x] 1 Root: effect audit, CLI name, guided workflow (CHANGED, V5): propose writes the filesystem, not idempotent; optional propose step in invent_anything

## Wave 9: guidance

- [x] 1.2.2.2.1.1 Skill reference (CHANGED, 95 lines), 1.2.2.2.1.2 Build loop (NEW, 72 lines) and 1.2.2.2.2 User guide (CHANGED, 118 lines, V5); claims checked against the rule vocabulary. Crash recovery of the red check is asserted by the Engine boundary test

## V15: constraints recurse (added by the user)

- [x] Ledger: `blocked` gains `invariant` and `best_achievable` (Requests carries them in the restructure)
- [x] Rules and Status: contingent blocked is `needs_resolution` and keeps decomposition open; next action `resolve_blocked` (decompose like a root); invariant gives `bounded`. Build admission counts unresolved constraints
- [x] Root verdict: `bounded` only by invariants; Diagram colours `needs_resolution`
- [x] Tool texts: decide explains contingent and invariant constraints (guidance docs: wave 9)

## V16: the three questions

- [x] Ledger: optional `knowledge.how_it_works`
- [x] Requests, Brief and Rules guidance carry it (tool texts: wave 8)

## Acceptance

- [x] Replay dry run (`--print`) found a tree-order defect: Results (under Workflow contracts) imported the verdict type from Root verdict (under Workflow steps, later in post-order). Fixed by moving `InventionVerdict` into Results as the schema's output type; Root verdict re-exports it
- [x] Replay dry run found that leaf Event entries had no test of its own; added `InventionEventEntries.test.ts` (8 tests)

- [x] Replay the whole tree through the built CLI with `require_red` and the import audit; the root reaches `complete`; the event log replays to the ledger on disk; the brief, diagram, history and verdict outputs are checked. Result: 109 nodes (55 leaves, depth 11) decomposed in 286 s; 109 builds, 70 of them red-checked, all passing; verdict `complete`; `modified_nodes` empty; 329 events replay to the ledger exactly. The root build first failed because `tests/boundary/mcp/inventionMcp.test.ts` still listed five tools; the failed build stays in the history at revision 328, and the fixed test passed at revision 329
- [x] Gate cleanups, each rebuilt through IA itself (a changed built file shows in `modified_nodes`; resubmitting it marks its ancestors and `depends_on` dependents ready, and the replay's `--rebuild` mode follows them to the root): oxfmt wrapped two lines in Ledger lock; knip found Model's unused `InventionRule` re-export (removed); typed lint flagged `unbound-method` seven times, so the store and probe ports now declare plain function members (which also exposed lock mocks typed `Promise<never>` that method bivariance had hidden; they now use the port's own function type)
- [x] Repo gates: the invention suites, `test:fast`, the focused boundary tests, `check:fast`, oxfmt, knip, `knip:production`, `lint:typed`, `docs:check`. Results: invention suites 67 files / 595 tests; `test:fast` 1,600 files / 29,871 tests; 15 focused boundary files / 109 tests; check:fast, oxfmt, knip, lint:typed (no warnings left in invention code), docs:check, test discovery (3,579 files), module boundaries and architecture guards all clean; `knip:production` keeps one advisory: `replayInventionEvents` is used by tests and the acceptance replay, not by production code. After the cleanups, IA rebuilt 78 dependent nodes (46 red-checked) back to `complete`, with 416 events replaying to the ledger exactly
- [ ] Commit and push to `main` on the private remote
