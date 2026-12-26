# IA v5: adopt any codebase, verify it fast

Growing IA's own tree in v4 still took a 149-line driver script. It drafted every decision, mapped each file to its tests, picked which nodes got the mutation check, and worked around two limits: a build records at most 64 test files, and the repo's runner takes exact paths only.

It was also slow. 79 of the tree's 94 splits have no glue code, yet each one re-ran every test in its subtree, 521 test-file runs in all. Reverify rebuilt 94 nodes one at a time. Gathering stopped after one REA probe, and the plan trees in the spec docs were maintained by hand.

v5 removes each of these. Every requirement below names the problem it answers.

## Requirements

### Tier 1: no script, no waste

- Y1. **Adopt existing code.** `adopt_invention` takes workspace files and does everything the v4 driver did:
  - places them with extend, including the importers' dependencies;
  - drafts each new leaf's knowledge from source;
  - decides each new leaf buildable from source: its interface from the exports, its estimate from the measured size capped at 120 under the spill rule, `depends_on` from the placement, its planned files, and a test plan naming its discovered tests;
  - builds and reverifies until the tree is complete, using discovered tests.

  `build: false` stops after deciding. With `apply: false` it previews the placements and the drafted decisions and writes nothing. Answers: the v4 driver script.

- Y2. **Test discovery and runner config.**
  - A workspace may declare its test runner once in `.ia/config.json`: `{ "test_runner": { "command": [...], "focused_command"?: [...], "focused_pattern"?: "<regex>" } }`. IA appends the test file paths to the command, and uses `focused_command` when any path matches `focused_pattern`.
  - IA discovers a node's tests itself. They are the colocated tests of its implementation files (`x.test.ts`, `x.spec.ts`, `test_x.py`, `x_test.py`, `x_test.go`), plus every test file that imports one of its files.
  - `submit_invention_build` may then omit `test_files` and `test_command`, and reverify can build nodes that were never built.
  - A build may record up to 2048 test files and command arguments, so large splits need no workaround.

  Answers: hand-mapped tests and the 64-file limit.

- Y3. **Glue-free splits complete themselves.** A split decision may say `integration: "none"`. Such a split is complete as soon as its children and dependencies are complete, and it needs no build.
  - Its stamp is derived from its children's stamps, so a parent still sees any change below it.
  - Splits inserted by extend are `integration: "none"`.
  - A new decision kind `integration` switches an existing split to `"none"` or `"tests"` without reopening it.

  Answers: 521 redundant test-file runs.

- Y4. **Parallel reverify.** `reverify_invention` gains:
  - `concurrency` (1 to 8): rebuilds nodes that don't depend on each other at the same time, in waves;
  - `include_unbuilt`: also builds never-built nodes whose tests can be discovered.

  With concurrency above 1, red checks run in sandboxes. Answers: 94 sequential rebuilds.

### Tier 2: deeper and self-documenting

- Y5. **Deeper gathering.** `gather_invention_knowledge` gains `depth` (0 to 3, default 0). For each level, IA runs the next probes REA suggested on the target and adds their Evidence to the sealed bundle. A probe that fails becomes a gap naming the probe and the reason.
- Y6. **The plan from the ledger.** `inspect_invention` with `view: "plan"` returns a Markdown plan:
  - a tree block in the format the spec docs use (id, title, kind, files or glue, status);
  - a section per node with its goal, knowledge, decision contract, files, tests and build.

  The docs can then be regenerated instead of hand-maintained.

### Tier 3: reach

- Y7. **CI.** `verify_invention` with `report: "junit"` adds a `junit` string, one test case per check. The guide gains a CI recipe: verify on every push and fail on not ok; reverify on change; publish the JUnit report.
- Y8. **Smarter mutations.** Three new operators:
  - remove a call statement;
  - negate an `if` or `while` condition;
  - replace a returned value with the language's empty value.

  `require_mutation` and `survey_invention_tests` accept `ignore`, a list of equivalent mutants (`{ file, line, operator, reason }`). Ignored mutants are left out of the score and recorded with the build.

## Non-goals

- IA stays model-free. C and C++ stay out of scope. A sandbox is not a security boundary.
- Deeper gathering only runs probes that need nothing but the target path.

## Acceptance

Starting from the v4 ledger (complete, 189 nodes):

1. IA switches its glue-free splits to `integration: "none"`.
2. `adopt_invention` adopts every new v5 file and builds until the tree is complete, using the runner config and discovered tests.
3. `reverify_invention` with `concurrency` rebuilds what v5 changed.
4. `verify_invention` reports ok, with a JUnit report.
5. The plan view exports the tree.
6. The repo gates pass.
