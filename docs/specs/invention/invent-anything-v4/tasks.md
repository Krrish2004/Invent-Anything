# IA v4 tasks

Each leaf follows [plan.md](plan.md). Builders write the tests first, typecheck with `npm run typecheck` (never `npx tsc`) and run the whole invention suite before reporting. At most three builders run at once.

## Wave 1: domain

- [x] Insert (X1)
- [x] Placement (X1)
- [x] Stale status (X2)
- [x] Verification report (X6)
- [x] Strengthen brief (X5)
- [x] Source docs (X3)
- [x] Source draft (X3)
- [x] Reuse and calibration (X7 X8)

## Wave 2

- [x] Schemas
- [x] Ports and build (X4 X7)
- [x] Source describe (X3)
- [x] Sandbox and survivors (X4 X5)
- [x] Extend workflow (X1): reported leaf ids and dependencies stay final after later insertions (fixed by the planner); anchors stay as of their own step so the inserts replay in order

## Wave 3

- [x] Reverify and verify (X2 X6): reverify picks the earliest stale or ready-with-a-recorded-build node in post-order and reports why it stopped in `limitations`; verify is read-only
- [x] Survey and gather, Inspection (X3 X5 X2): survey briefs only weak nodes; gather from source drafts with upstream titles; inspect with `verify_files` marks stale nodes and carries `estimate_ratios`
- [x] Service and Engine glue: extend, reverify, survey, verify; composition wires source describe and the sandbox

## Wave 4

- [x] Surfaces: texts, contracts, MCP, CLI (verify exits non-zero), effects, guided workflow: 14 tools; `verify-invention` exits 1 when not ok (CLI boundary test)
- [x] Docs: skill reference 187, build loop 136 (maintenance and growth loops; `isolate` makes parallel checks safe), guide 221; conformance lists the new tools
- [x] Boundary tests: `inventionV4` and `inventionV4Health`, 8 cases over the real engine (extend with event replay, gather from source, stale and reverify, verify, isolated red and mutation, survey, reuse and drift, calibration). They showed a corrupt event log failed `verify` as a call error; it is now a verification problem, as CI needs

## Acceptance

- [x] First acceptance run: `extend_invention_tree` refused its own input with `tree_order`. `inventionStrengthenBrief.ts` imports no tree file, and its only importer is another new file (the Survey workflow), so placement treated it as having neither and put it after the last leaf, where Survey could not follow it. Fixed in Placement: an importer that is not placed yet counts through its own importers, so the helper lands before the Service that will import Survey. The refused preview wrote nothing, so the run restarted on the unchanged v3 ledger
- [x] Second acceptance run: IA placed all 16 files, gathered their knowledge from source, built 10 new nodes and reverified 32, then its import audit refused a rebuild. A file placed before its importer lands earlier in build order, but the importer did not depend on it. New `depend` command (`inventionDepend.ts`, logged and replayed like any command) appends an earlier node to an existing node's `depends_on` and keeps its build, which then goes stale. Placement now emits a dependency for every existing importer that does not already contain the leaf, and extend commits the inserts, then the dependencies. The run restarted from the v3 ledger
- [x] Third run (with both fixes): IA extends its v3 ledger with the v4 files, gathers their knowledge from source, builds them (with `require_red`, and `require_mutation` with `isolate` for v4 leaves), and reverifies the changed v3 nodes; `verify_invention` reports ok and the root is `complete`. Result: `extend_invention_tree` placed 17 files (including the new Depend module) and added the importers' dependencies; 34 new nodes built; `reverify_invention` rebuilt 94 nodes; 17 v4 leaves mutation-checked in isolated sandboxes with 83 of 89 mutants killed (93%); `verify-invention` exits 0 with `ok: true` and no problems; `modified_nodes` empty. Driver lesson: a split inserted high in the tree has more than the 64 test files a build records, and the repo's runner takes exact paths only, so such a split runs its full list through `ia-archive/run-test-list.mjs` and records the first 64
- [x] Mutation survey of the v4 leaves: 14 of 16 passed at once; the maintenance tool texts (1 of 5: example values unchecked) and the maintenance requests (3 of 6: three untested limits) were strengthened to 5 of 5 and 6 of 6
- [x] Repo gates: `test:fast` 1,637 files / 30,298 tests; invention suite 1,022 tests; 21 focused boundary files / 133 tests; check:fast, oxfmt, knip, knip:production, lint:typed (no invention warnings), docs:check, test discovery (3,622 files), module boundaries and architecture guards all clean
- [x] Commit and push to `main` on the private remote: `aebb104e2`
