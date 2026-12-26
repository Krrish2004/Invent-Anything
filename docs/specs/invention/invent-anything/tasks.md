# Tasks

Each task is one node of the tree in [plan.md](plan.md). A leaf is done when its test passes and its files hold at most 120 non-blank lines; a split is done when both children are done and its own test passes.

- [x] 1.1.1.1.1.1.1 Ledger schema (R2): 104 lines, 18 tests
- [x] 1.1.1.1.1.1.2 Tree shape (R2): 45 lines, 11 tests
- [x] 1.1.1.1.1.1 Model: 115 lines, 16 tests
- [x] 1.1.1.1.1.2.1.1 Understanding (R3): 40 lines, 5 tests
- [x] 1.1.1.1.1.2.1.2.1 Split rule (R4): 82 lines, 10 tests
- [x] 1.1.1.1.1.2.1.2.2 Leaf rules (R3, R5): 71 lines, 9 tests
- [x] 1.1.1.1.1.2.1.2 Decision glue (reopened from a 176-line leaf): 43 lines, 23 tests
- [x] 1.1.1.1.1.2.1 Top-down rules: Understanding and Decision suites pass together
- [x] 1.1.1.1.1.2.2.1 Status (R5, R8): 76 lines, 19 tests
- [x] 1.1.1.1.1.2.2.2.1 Build admission (R8, R10): 81 lines, 6 tests
- [x] 1.1.1.1.1.2.2.2.2 Build file rules (R6): 51 lines, 4 tests
- [x] 1.1.1.1.1.2.2.2 Build rules glue (reopened from a 168-line leaf): 51 lines, 4 tests
- [x] 1.1.1.1.1.2.2 Bottom-up rules: Status and Build rules suites pass together
- [x] 1.1.1.1.1.2 Rules (R9): 94 lines, 9 tests, re-run after both children were complete
- [x] 1.1.1.1.1 Method: 39 lines, 4 integration tests (each step checks the next action and soundness)
- [x] 1.1.1.1.2.1.1.1 Requests: 118 lines, 8 tests
- [x] 1.1.1.1.2.1.1.2 Results: 73 lines, 6 tests; red step skipped, so three deliberate breakages were tried and the tests caught all three
- [x] 1.1.1.1.2.1.1 Schemas: Requests and Results suites pass together (level inserted in wave 5)
- [x] 1.1.1.1.2.1.2.1 Decomposition tool texts: 83 lines; one overclaim corrected
- [x] 1.1.1.1.2.1.2.2 Build tool texts: 51 lines; the line-limit scope corrected
- [x] 1.1.1.1.2.1.2 Tool texts: both suites pass together (20 tests)
- [x] 1.1.1.1.2.1 Workflow contracts: 67 lines, 5 tests; subtree 39 tests
- [x] 1.1.1.1.2.2.1.1 Progress (R9): 51 lines, 5 tests
- [x] 1.1.1.1.2.2.1.2 Rows: 71 lines, 10 tests
- [x] 1.1.1.1.2.2.1 Projection glue (split before building): 40 lines, 6 tests
- [x] 1.1.1.1.2.2.2.1 Change detection (R8): 56 lines, 6 tests
- [x] 1.1.1.1.2.2.2.2 Verdict (R7): 33 lines, 7 tests
- [x] 1.1.1.1.2.2.2 Build verification glue (R6, R7, R8; split before building): 78 lines, 8 tests; the test never runs after a refusal
- [x] 1.1.1.1.2.2 Workflow steps: glue Inspection 74 lines, 8 tests (added in wave 6)
- [x] 1.1.1.1.2 Workflow parts: glue Service support 79 lines, 11 tests; whole subtree 100 tests in 13 files
- [x] 1.1.1.1 Foundations: Method and Workflow parts suites pass together (level inserted in wave 7)
- [x] 1.1.1.2.1 Ledger commits: 117 lines, 7 tests
- [x] 1.1.1.2.2 Build submission (R7, R8): 100 lines, 8 tests, including the upstream-rebuild race
- [x] 1.1.1.2 Service workflows: both suites pass together
- [x] 1.1.1 Service core glue (R10; reopened from a 231-line leaf): 99 lines, 9 tests; no test ignores a call's result; all invention suites 291 tests
- [x] 1.1.2.1 Ledger file (R1): 101 lines, 11 tests
- [x] 1.1.2.2.1 Build files (R6): 69 lines, 9 tests
- [x] 1.1.2.2.2 Test command (R7): 93 lines, 9 tests
- [x] 1.1.2.2 Build probe: Build files and Test command suites pass together
- [x] 1.1.2 Local adapters: Ledger file and Build probe suites pass together
- [x] 1.1 Engine: 10 lines; the real filesystem and process test passes (complete, then an edited leaf is detected and the parent's rebuild refused)
- [x] 1.2.1 MCP registration: 37 lines, 4 tests including R10 over MCP; no cast, since Results uses `exactOptional`
- [x] 1.2.2.1 CLI commands: 81 lines, 5 in-process boundary tests; accepts the guide's flags
- [x] 1.2.2.2.1 Skill reference: 93 lines
- [x] 1.2.2.2.2 User guide: 108 lines
- [x] 1.2.2.2 Agent guidance (split at replay planning, 201 lines together): 5 conformance tests over both
- [x] 1.2.2 CLI and guidance: both suites pass together
- [x] 1.2 Surfaces: MCP registration and CLI and guidance suites pass together
- [x] 1 Root wiring and boundary tests: family, registrars, guided workflow; inventionMcp and inventionCli pass; typecheck, lint, format, knip, boundaries and test discovery are clean
- [x] Glue dependencies: a split decision accepts `depends_on` (R5, R8); 7 files changed, all within 120 lines; invention suites 316 tests
- [x] Replay this tree into an IA ledger and reach `complete` (acceptance): 49 nodes (25 leaves, 24 splits, depth 8) driven through the built `rea` CLI, with knowledge cited to this plan, real `depends_on` from imports, and every node's files measured and tests run by IA. 49 of 49 builds passed with 0 refusals; `verify_files` reports nothing modified; 376 s. The first run caught a sibling dependency inversion that 316 unit tests missed (see Lessons).

## Verification (2026-11-14)

- Every invention source suite: 34 files, 316 tests passed.
- Repo source group (`npm run test:fast`): 29,601 tests passed. One failure, a stale generated `.cursor-plugin` skill copy caused by the SKILL.md link, was regenerated and its test passes.
- Focused boundary tests (`test:focused`): invention MCP, CLI, CLI commands, Engine, product catalog, CLI tool coverage, tool families, guided workflows (MCP and CLI), server identity, deferred runtime and CLI startup imports. 12 files, 100 tests passed.
- `check:fast` (typecheck and lint), `oxfmt --check .`, `knip`, `knip:production`, `lint:typed`, `verify:module-boundaries`, architecture guards, test discovery and `docs:check`: clean. The new code has no typed-lint diagnostics and no reachability candidates.
- Not covered: real cross-process concurrency on one ledger, which is a stated limitation, and any real-provider analysis tooling (IA uses none).
