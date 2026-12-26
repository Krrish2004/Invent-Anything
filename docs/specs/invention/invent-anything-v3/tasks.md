# IA v3 tasks

Built in waves of at most three builder agents. Each leaf follows [plan.md](plan.md), with tests first, `npm run typecheck` (never `npx tsc`) and the whole invention suite before reporting.

## Wave 1

- [x] 1.1.1.1.1.1.1.1 Ledger and vocabulary (W3 W5 W6 W7): ledger 133 lines (spilled), vocabulary 43
- [x] 1.1.1.1.1.1.1.2 Stamps and spill (W5 W7): status 99, build 66, file rules 57; 609 invention tests
- [x] 1.1.1.1.1.2.1.1.1 Language imports (W8): 197 lines (spilled); TS/JS, Python, Go, Rust, including Rust brace groups
- [x] 1.1.1.1.1.2.1.1.2 Language interface (W5 W8): 178 lines (spilled); bodies and private helpers don't change the interface
- [x] 1.1.1.1.1.2.1.2.1 Dependency graph (W2): 123 lines, iterative Tarjan (50,000-file chain test)
- [x] 1.1.1.1.1.2.1.2.2.1 Dependency layout (W2): 157 lines (spilled); found that the proposal schema and Proposal apply drop `files` and `depends_on` (fixed in the Results leaf)
- [x] 1.1.1.1.1.2.1.2.2.2 Waves (W4): 46 lines

## Wave 2

- [x] 1.1.1.1.1.1.2.1 Swap (W3): 82 lines; keeps builds, rewrites `depends_on`, refuses `tree_order`; a logged swap replays exactly
- [x] 1.1.1.1.1.1.2.2 Planned-owner audit (W3): 58 lines; built owners win over planned ones; 658 invention tests
- [x] 1.1.1.1.1.2.2.1.1 Claims (W4): 119 lines
- [x] 1.1.1.1.1.2.2.1.2 Mutants (W6): 121 lines; never mutates strings, comments, docstrings or template literals
- [x] 1.1.1.1.1.2.2.2.1 Evidence draft (W1): 128 lines; validates against the ledger's knowledge schema; at most 32 sources
- [x] 1.1.1.1.1.2.2.2.2.1 Catalog (W9): 114 lines
- [x] 1.1.1.1.1.2.2.2.2.2 Report (W10): 95 lines

## Wave 3

- [x] 1.1.1.1.2.1 Requests: agent requests 92 lines; build requests 90; propose `strategy` defaults to dependency
- [x] 1.1.1.1.2.2.1 Results, plus the proposal node's `files` and `depends_on` and Proposal apply carrying them: results 149 lines (spilled), separate catalog search result schema
- [x] 1.1.1.1.2.2.2 Next action: gather and claim guidance; build text states the 120 target and 240 spill
- [x] 1.1.2.1.1 File staging (W6): 100 lines; Red check reduced to 39 lines on top of it
- [x] 1.1.2.1.2.1 Mutation check (W6): 149 lines (spilled); originals restored even on abort; shares the red check's stage slot
- [x] 1.1.2.1.2.2 Interface digest (W5): 42 lines
- [x] 1.1.2.2.1 Import scan (W8): 115 lines; Python, Go (go.mod), Rust; 701 invention tests
- [x] 1.1.2.2.2.1 Claims file (W4): 93 lines; atomic write, validated on write
- [x] 1.1.2.2.2.2 Catalog file (W9): 112 lines; absolute path, 16 MiB cap, line-numbered errors

## Wave 4

- [x] 1.1.1.2.1.1 Ports: store gains claims and catalog members, probe gains mutationCheck, interfaceDigest, analyzeTarget and writeEvidenceBundle (all function properties)
- [x] 1.1.1.2.1.2.1 Build checks (W5 W6): 158 lines (spilled); `tests_weak` lists up to 5 survivors
- [x] 1.1.1.2.1.2.2.1 Build workflow (W5 W6): 115 lines; red, mutation, tests, then interface digest
- [x] 1.1.1.2.1.2.2.2 Build submission (W4): 127 lines; claims checked under the lock and released on a pass; 773 invention tests
- [x] 1.1.1.2.2.1.1 Gather workflow (W1): 115 lines; seals `.ia/evidence/<node>.json`, drafts, applies through the evidence check
- [x] 1.1.1.2.2.1.2 Claim workflow (W4): 95 lines; returns the claimed node's brief
- [x] 1.1.1.2.2.2.1 Catalog workflow (W9): 62 lines
- [x] 1.1.1.2.2.2.2.1 Proposal workflow (W2): dependency strategy; a fallback to directory is reported in `limitations`
- [x] 1.1.1.2.2.2.2.2 Inspection views (W4 W10): waves, report (with history when events exist), claims

## Wave 5

- [x] 1.1.1 Service glue: gather, claim, publish, searchCatalog; `#handle` generic over the result type; build reports carry the committed `interface_id`
- [x] 1.1 Engine glue (composition): claims and catalog stores; mutation, digest and REA analysis probes (`inventionEvidence.ts` loads lazily); environment injectable
- [x] 1.2.1.1 Tool texts: four new tool texts; swap, planned files, spill, mutation, claims, cutoff, views
- [x] 1.2.1.2 Tool contracts and MCP registration: ten tools; effect audits (gather launches REA helpers, search is read-only)
- [x] 1.2.2.1 CLI and root: four commands (81 lines), inspect views derived from the request schema, guided workflow gains gather and the claim loop; two-process claims test 3 of 3

## Wave 6

- [x] 1.2.2.2.1 Docs: skill reference 124, build loop 105, guide 161; conformance lists ten tools
- [x] 1.2.2.2.2 Boundary tests: `inventionV3` and `inventionV3Views` (8 cases over the real engine, including gather from a real zip). They caught a real bug: the event log's build outcome schema rejected `interface_digest` and `mutation`, so reading the log failed after any v3 build; fixed by reusing the ledger's field schemas

## Acceptance

- [x] Add the v3 nodes to the product tree and dry-run the replay for order: 155 nodes, 78 leaves; every import points at an earlier node; every node has its own tests
- [x] First replay run: the replay estimated each leaf at its real size, so Ledger schema (133 lines, spilled) failed the 120 estimate cap. Under the spill rule an estimate stays within 120 and the build may spill, so the replay now caps its estimates at 120
- [x] Second run: the mutation check refused Ledger schema (3 of 6 mutants caught), exactly its job. A survey over all 48 v3 leaves with the real check found 15 weak suites: untested schema limits (Ledger, requests, Results, Events, Catalog), numbers and example values in tool texts not checked against the real constants, and four logic gaps (Language interface, Interface digest, File staging, CLI commands). Three builders strengthen those tests; the source is unchanged
- [x] Re-survey after strengthening: all 15 suites now pass the real mutation check (14 kill every mutant, Catalog 5 of 6); the invention suite grew to 855 tests
- [x] Replay the whole tree with `require_red` and `require_mutation` on v3 leaves; root `complete`, events replay exactly. Result: 155 builds, all passing; 93 red-checked; 48 mutation-checked with 211 of 240 mutants killed (88%); 21 builds spilled past 120 lines and were accepted under the spill rule; verdict `complete`; `modified_nodes` empty; 466 events replay to the ledger exactly; the brief, diagram, history, waves and report views all answer (27 minutes)
- [x] Gate cleanups rebuilt through IA: knip found two unused request types in Agent requests (removed) and the `finishStage` alias duplicating `restoreInterruptedStage` in File staging (removed; Mutation check calls the original)
- [x] Rebuild loop lessons: picking ready nodes first tried to build Engine over unverified changes (IA refused with `upstream_changed`), and picking changed nodes first grabbed a parent before its child (IA refused with `upstream_incomplete`). The loop now picks the earliest node in build order among the changed and the ready, which is always buildable
- [x] Typed lint left two `no-base-to-string` warnings in v3 code, now fixed. The rebuild touched only 10 nodes: File staging's and the Engine's public interfaces did not change, so the interface cutoff kept Red check, Mutation check and the CLI nodes complete. 504 events replay exactly
- [x] Repo gates: `test:fast` 1,621 files / 30,131 tests; invention suite 855 tests; 18 focused boundary files / 120 tests; check:fast, oxfmt, knip, knip:production, lint:typed (no invention warnings), docs:check, test discovery (3,603 files), module boundaries and architecture guards all clean
- [ ] Commit and push to `main` on the private remote
