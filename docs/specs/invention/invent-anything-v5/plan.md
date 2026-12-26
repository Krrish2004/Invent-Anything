# IA v5 plan

Requirements Y1–Y8 are in [spec.md](spec.md).

The [v3 Conventions](../invent-anything-v3/plan.md#conventions) and the [v4 plan](../invent-anything-v4/plan.md) apply:

- the memory budget: never `npx tsc`, only `npm run typecheck`, at most three builders;
- ports use function properties;
- new stored fields are `.exactOptional()`;
- the spill rule: 120 lines is the target, 240 the limit;
- no C or C++;
- builders never mutate shared sources to test a mutant.

## Domain contracts

### Integration none and derived stamps (Y3)

- **Ledger:** the split decision gains `integration: z.enum(["none", "tests"]).exactOptional()`. Absent means `"tests"`, which is v4 behavior.
- **Status:** a split with `integration: "none"`:
  - is `complete` when all its upstream (children and `depends_on`) are complete, and `waiting` otherwise;
  - never needs or requires a build;
  - can never be stale.
- **Derived stamps:**
  - `passingBuildId` stays build-based.
  - New `buildStampOf(ledger, node)`: for a `"none"` split, the max of its upstream stamps (children's build stamps, recursively, and `depends_on` interface stamps), or null if any is null. For other nodes it is `passingBuildId`.
  - `interfaceStampOf` for a `"none"` split is the max of its children's interface stamps.
  - `upstreamStampsOf` uses `buildStampOf` for children and `interfaceStampOf` for `depends_on`.
  - Old ledgers keep their meaning.
- **Insert:** splits created by `insertLeaf` carry `integration: "none"`.
- **Decision kind `integration`:** `{ kind: "integration", integration }` applies to an existing split without reopening it. It keeps knowledge, children and builds, and changes only the field. On a non-split it is refused with `not_decided` or `not_buildable` (use the existing rule that fits). The decide request schema, `decisionInputOf`, the decision dispatch and event replay accept it.
- **Build admission:** submitting a build for a `"none"` split is refused with `not_buildable`: "Split N has no integration tests; it completes when its children do."

Tests:

- a `"none"` split completes with its children, without a build;
- a child rebuild makes the grandparent of a `"none"` split stale through the derived stamp;
- the interface cutoff still holds through a `"none"` split;
- old splits behave as before.

### Test discovery, limits and plan export (Y2 Y6)

- **`inventionTestDiscovery.ts` (pure):** `discoverTests(files: readonly string[], testFiles: readonly string[], testImports: ReadonlyMap<string, readonly string[]>): string[]`, sorted and unique.
  - Colocated tests for each file: `x.test.ts`/`.tsx`/`.js`/`.mjs` and `x.spec.*` beside `x.*`; Python `test_x.py` or `x_test.py` in the same directory; Go `x_test.go`.
  - Plus every test file whose imports include one of the files.
  - `isTestFile(path)` recognizes those patterns, plus paths under a `tests/` or `test/` directory or a `__tests__/` directory.
  - `runnerCommand(runner: { command; focused_command?; focused_pattern? }, tests): string[]` returns `focused_command` when any test matches `focused_pattern`, else `command`, followed by the test paths.
- **Limits:** in the ledger build, `test_files` max 2048 and `test_command` max 2048. In the submit request, `test_files` max 2048, `test_command` max 2048, and both become optional (`test_command` `.exactOptional()`; when omitted, the workflow resolves it, see Application). Every existing fixture stays valid.
- **`inventionPlanMarkdown.ts` (pure):** `inventionPlanMarkdown(ledger, statuses): string`.
  - It starts with `# <name> plan`, the goal and the verdict.
  - `## Tree` has a fenced block with one row per node, in pre-order, as `id<pad>title<pad>split|leaf<pad>files or glue<pad>status`. Columns are padded to the longest id and title. A leaf shows its files, or planned files when unbuilt. A split shows `integration: none` or its glue.
  - `## Nodes` has a `### <id> <title>` section per node:
    - goal;
    - what it is, what it does and how it works;
    - the decision (interface, approach and test plan, or the split's glue and integration);
    - `depends_on`;
    - files and tests from the build;
    - build status and size, with spill and mutation score.

### Smarter mutants, ignore list and decisions from source (Y8 Y1)

- **`inventionMutants.ts` gains operators,** still deterministic and still skipping strings, comments and imports:
  - a line whose trimmed text is a lone call statement (`name(...);` or `obj.method(...);`, not `return`, `const`, `let`, `throw` or `await x =`) becomes the same indentation plus `;` (call removed), operator `call->removed`;
  - `if (cond)` becomes `if (!(cond))` and `while (cond)` becomes `while (!(cond))` (operator `if-negate` or `while-negate`), and Python `if cond:` becomes `if not (cond):`;
  - `return <expr>;` (non-empty) becomes `return undefined;` in TS/JS, Python `return <expr>` becomes `return None`, and Go and Rust are skipped (operator `return->empty`).

  The existing tests stay valid; the new operators take part in the even spread.

- **Ignore list:**
  - The build request gains `require_mutation.ignore: [{ file, line, operator, reason }]` (max 64), and the survey request gains the same `ignore`.
  - Pure `scoreWithIgnored(run, ignore)` returns `{ mutants, killed, ignored }`, where surviving mutants matching an ignore entry are dropped from both counts.
  - The ledger build's `mutation` gains `ignored: int .exactOptional()`.
- **`inventionSourceDecision.ts` (pure):** `decisionFromSource(description, placement: { depends_on }, tests: string[], loc: number)` returns a buildable decision input:
  - `interface`: the export signatures joined with "; " (capped at 4000), or "No exports" when there are none;
  - `approach`: `"Implemented in <path>: <first sentence of the file doc or the first export doc>"`;
  - `test_plan`: `"Tests: <tests>"` or `"No tests discovered; add <colocated name>."`;
  - `estimated_loc`: `min(120, max(1, loc))`;
  - `depends_on`, `files: [path]`, and `prior_art`: "existing code adopted by adopt_invention".

## Application and adapters

### Runner config, test listing and parallel reverify (Y2 Y4)

- **Ports:**
  - store `readConfig?(workspace, operation)` returns `{ test_runner? }`, read from `.ia/config.json`, with a missing file meaning `{}`;
  - probe `listTests?(workspace, operation)` returns every test file in the workspace: `git ls-files -co --exclude-standard` filtered by `isTestFile`, falling back to a walk that skips `node_modules`, `.git`, `.ia` and `dist`.
- **Adapters:**
  - `InventionConfigFile.ts` reads and validates the config with a Zod schema; invalid content is an input error.
  - `InventionTestListing.ts` lists the test files.
- **Resolving tests for a node:** `resolveTests(context, ledger, node, operation)`.
  - The implementation files are the node's build files, else its planned files.
  - The tests are `discoverTests` over all listed test files and their imports (one `probe.imports` call).
  - The command is `runnerCommand(config.test_runner, tests)`.
  - It refuses with an input error when there is no runner config, or when a leaf has no tests.
- **Build submission:** when `test_command` is omitted, resolve it, filling `test_files` too.
- **Reverify:**
  - `include_unbuilt` (default false): never-built `ready_to_build` nodes are candidates, built with resolved tests.
  - `concurrency` (1–8, default 1): each round takes every candidate whose upstream is complete and none of whose upstream is another candidate, capped at `concurrency`, and submits them together with `Promise.all`. Each submission keeps the lock only for its record section, as today. With concurrency above 1 and `require_red`, `isolate: true` is set.
  - `integration: "none"` splits are skipped, since they complete by themselves.
  - The result lists `rebuilt` in completion order.

### Deeper gather and JUnit verify (Y5 Y7)

- **The analyzer port changes** to `analyzeTarget(target, signal?, operations?: readonly string[])`. The composition runs `inspect_artifact`, then each named operation through `runProviderAnalysis(target, op, {}, undefined, signal)`. It returns the Evidence plus `failures: { operation; reason }[]` (adapt the port's result type and keep the old callers working).
- **Gather with `depth`:**
  1. After the first inspection, read the next probes from the inspect record's unexplored branches.
  2. Run them, and repeat on new records up to `depth` levels, at most 8 probes in total.
  3. Seal all the records, and add each failure to the gaps as `"probe <op> failed: <reason>"`.
- **Verify with `report: "junit"`:** a pure `verificationJunit(name, verification, modified_nodes, replay)` builds a JUnit XML `testsuite` named after the invention, with one test case for the file digests per built node and one for the event replay. Its failures carry the problem text, XML-escaped. The result gains `junit`. The verify request gains `report: z.enum(["json", "junit"]).default("json")`.

### Adopt workflow (Y1)

`adoptInWorkspace(context, request, signal?)`. The request is `{ workspace, files, apply: false, build: true, require_red: false, concurrency: 1, expected_revision? }`.

1. Extend preview, or extend apply with `apply`.
2. For each placement: describe its source, gather from source and apply the draft, resolve its tests, then `decisionFromSource` and decide.
3. With `build`, reverify with `include_unbuilt`, `concurrency` and `require_red` until nothing remains.
4. Without `apply`, return the placements and the drafted decisions with nothing written.

The result gains `adopted: { leaf_id, path, tests }[]` plus `rebuilt` and `remaining`.

## Waves

| Wave | Builder A                                      | Builder B                           | Builder C                                   |
| ---- | ---------------------------------------------- | ----------------------------------- | ------------------------------------------- |
| 1    | Integration none and derived stamps            | Test discovery, limits, plan export | Mutants, ignore list, decisions from source |
| 2    | Runner config, test listing, parallel reverify | Deeper gather, JUnit verify         | (planner: schemas and ports)                |
| 3    | Adopt workflow                                 | Service, composition, surfaces      | Docs, then boundary tests                   |

## Acceptance

See the spec. IA adopts its own v5 files, starting from the v4 ledger.
