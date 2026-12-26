# Plan

IA is built with its own method. This file is the decomposition: every node below is either a leaf that one builder writes within 120 non-blank lines, or a split whose two children are joined by the named glue. Builders read **Conventions** and their own node section; nothing else in this file binds them.

## Layout

Dependencies flow inward, as in the rest of REA: `src/domain/invention` (pure rules and schemas), `src/contracts/invention` (tool contracts), `src/application/invention` (workflow over ports), `src/invention` (local filesystem and process adapters), `src/composition/invention.ts`, then `src/server` and `src/cli`. The public surface is a new `invention` tool family with five tools, each also a CLI command:

| MCP tool                     | CLI command                  | Service method    |
| ---------------------------- | ---------------------------- | ----------------- |
| `start_invention`            | `start-invention`            | `start`           |
| `record_invention_knowledge` | `record-invention-knowledge` | `recordKnowledge` |
| `decide_invention_node`      | `decide-invention-node`      | `decide`          |
| `submit_invention_build`     | `submit-invention-build`     | `submitBuild`     |
| `inspect_invention`          | `inspect-invention`          | `inspect`         |

## Tree

```
1              IA: Invent Anything      split  glue: registry wiring in existing files
1.1            Engine                   split  glue: src/composition/invention.ts
1.1.1          Service core             split  glue: src/application/invention/InventionService.ts (level inserted in wave 7)
1.1.1.1        Foundations              split  no glue; both children's tests together
1.1.1.1.1        Method                   split  glue: src/domain/invention/inventionMethod.ts
1.1.1.1.1.1      Model                    split  glue: src/domain/invention/inventionModel.ts
1.1.1.1.1.1.1    Ledger schema            leaf   src/domain/invention/inventionLedger.ts
1.1.1.1.1.1.2    Tree shape               leaf   src/domain/invention/inventionTreeShape.ts
1.1.1.1.1.2      Rules                    split  glue: src/domain/invention/inventionNextAction.ts
1.1.1.1.1.2.1    Top-down rules           split  no glue; both children's tests together
1.1.1.1.1.2.1.1  Understanding            leaf   src/domain/invention/inventionUnderstanding.ts
1.1.1.1.1.2.1.2  Decision                 split  glue: src/domain/invention/inventionDecision.ts (reopened in wave 3)
1.1.1.1.1.2.1.2.1  Split rule             leaf   src/domain/invention/inventionSplitRule.ts
1.1.1.1.1.2.1.2.2  Leaf rules             leaf   src/domain/invention/inventionLeafRules.ts
1.1.1.1.1.2.2    Bottom-up rules          split  no glue; both children's tests together
1.1.1.1.1.2.2.1  Status                   leaf   src/domain/invention/inventionStatus.ts
1.1.1.1.1.2.2.2  Build rules              split  glue: src/domain/invention/inventionBuild.ts (reopened in wave 4)
1.1.1.1.1.2.2.2.1  Build admission        leaf   src/domain/invention/inventionBuildAdmission.ts
1.1.1.1.1.2.2.2.2  Build file rules       leaf   src/domain/invention/inventionBuildFileRules.ts
1.1.1.1.2        Workflow parts           split  glue: src/application/invention/InventionServiceSupport.ts (glue added in wave 6)
1.1.1.1.2.1      Workflow contracts       split  glue: src/contracts/invention/inventionToolContracts.ts
1.1.1.1.2.1.1    Schemas                  split  no glue; both children's tests together (level inserted in wave 5)
1.1.1.1.2.1.1.1  Requests                 leaf   src/domain/invention/inventionRequests.ts
1.1.1.1.2.1.1.2  Results                  leaf   src/domain/invention/inventionResults.ts
1.1.1.1.2.1.2    Tool texts               split  no glue; both children's tests together
1.1.1.1.2.1.2.1  Decomposition tool texts leaf   src/contracts/invention/inventionDecompositionToolTexts.ts
1.1.1.1.2.1.2.2  Build tool texts         leaf   src/contracts/invention/inventionBuildToolTexts.ts
1.1.1.1.2.2      Workflow steps           split  glue: src/application/invention/InventionInspection.ts (glue added in wave 6)
1.1.1.1.2.2.1    Projection               split  glue: src/domain/invention/inventionProjection.ts (split before building)
1.1.1.1.2.2.1.1  Progress                 leaf   src/domain/invention/inventionProgress.ts
1.1.1.1.2.2.1.2  Rows                     leaf   src/domain/invention/inventionRows.ts
1.1.1.1.2.2.2    Build verification       split  glue: src/application/invention/InventionBuildWorkflow.ts (split before building)
1.1.1.1.2.2.2.1  Change detection         leaf   src/application/invention/InventionBuildChanges.ts
1.1.1.1.2.2.2.2  Verdict                  leaf   src/application/invention/InventionBuildVerdict.ts
1.1.1.2        Service workflows        split  no glue; both children's tests together
1.1.1.2.1      Ledger commits           leaf   src/application/invention/InventionLedgerCommits.ts
1.1.1.2.2      Build submission         leaf   src/application/invention/InventionBuildSubmission.ts
1.1.2          Local adapters           split  no glue; both children's tests together
1.1.2.1        Ledger file              leaf   src/invention/InventionLedgerFile.ts
1.1.2.2        Build probe              split  no glue; both children's tests together
1.1.2.2.1      Build files              leaf   src/invention/InventionBuildFiles.ts
1.1.2.2.2      Test command             leaf   src/invention/InventionTestCommand.ts
1.2            Surfaces                 split  no glue; both children's tests together
1.2.1          MCP registration         leaf   src/server/registerInventionTools.ts
1.2.2          CLI and guidance         split  no glue; both children's tests together
1.2.2.1        CLI commands             leaf   src/cli/inventionCommands.ts
1.2.2.2        Agent guidance           split  no glue files; the conformance test joins its children (split at replay planning)
1.2.2.2.1      Skill reference          leaf   .agents/skills/reverse-engineer-anything/references/invent-anything.md
1.2.2.2.2      User guide               leaf   docs/guides/invention/invent-anything.md
```

Build order follows readiness: every node whose dependencies are complete is built in parallel with the others. [tasks.md](tasks.md) records the order the build actually took.

## Conventions

- TypeScript ESM. Relative imports end in `.js`. `import { z } from "zod"` (Zod 4: `z.strictObject`, `z.int()`). `import type` for type-only imports (`verbatimModuleSyntax`). `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` are on.
- Expected failures are values: `Result`, `ok`, `err` from `src/domain/result.ts`. Never throw for a rule refusal.
- Never mutate an argument. Return new objects.
- One JSDoc line (`/** ... */`) above every export. No other commentary unless it states a constraint the code cannot.
- Implementation files of one node hold at most **120 non-blank lines in total**, comments included. Check with `grep -cve '^[[:space:]]*$' FILE`. Tests are not counted. If the unit cannot fit, stop and report; do not squeeze it by deleting required behavior.
- Export exactly the names listed for the node. Do not add other exports, files, dependencies or configuration.
- Tests are Vitest, colocated as `NAME.test.ts`, written before the implementation and seen failing first. Assert behavior through the listed exports only.
- Toolchain: prefix every command with `export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"`. Run tests with `npm run test:local -- PATH_TO_TEST`. Format with `npx oxfmt FILES`, lint with `npx oxlint FILES`, typecheck the node with `npm run typecheck` (no output means no errors in these files).
- Touch only the files named for the node. Do not commit.
- Look up a record keyed by caller data with `Object.hasOwn`, never `in` or plain indexing, so keys such as `toString` cannot reach inherited properties.
- A test that needs a directory calls `createTestTempDirectory("rea-invention-")` from `tests/fixtures/temporaryDirectory.ts`. That helper deletes the directory itself, and a lint rule forbids removing it yourself.
- Never guess how a library behaves at an edge. Probe it, then let the test assert what was observed.
- oxlint also caps every function at complexity 20, 4 parameters and 100 lines. Meet those caps with small private helpers, which need no JSDoc.
- Clear names beat line count. If the unit does not fit in 120 lines with readable names, report that the node must be split. Never compress it with one-letter names or other golfing.

## Shared types

Defined once by the owning node and imported by the others.

```ts
// inventionLedger.ts
type InventionSource = {
  basis: "observed" | "derived" | "inferred";
  reference: string;
};
type InventionKnowledge = {
  what_it_is: string;
  what_it_does: string;
  sources: InventionSource[];
};
type InventionDecision =
  | { kind: "split"; glue: string }
  | { kind: "atomic_fact"; statement: string; sources: InventionSource[] }
  | {
      kind: "buildable";
      interface: string;
      approach: string;
      test_plan: string;
      estimated_loc: number;
      depends_on: string[];
    }
  | { kind: "blocked"; constraint: string; unblock_condition: string | null };
type InventionBuildFile = { path: string; sha256: string; loc: number };
type InventionBuild = {
  build_id: number;
  passed: boolean;
  attempts: number;
  files: InventionBuildFile[];
  test_files: InventionBuildFile[];
  loc: number;
  test_command: string[];
  exit_code: number | null;
  duration_ms: number;
  upstream_build_ids: (number | null)[];
};
type InventionNode = {
  node_id: string;
  title: string;
  goal: string;
  knowledge: InventionKnowledge | null;
  decision: InventionDecision | null;
  build: InventionBuild | null;
};
type InventionLedger = {
  format: "rea.invention-ledger";
  version: 1;
  name: string;
  revision: number;
  nodes: Record<string, InventionNode>;
};
```

## 1.1.1.1.1.1.1 Ledger schema — `src/domain/invention/inventionLedger.ts`

Zod schemas and inferred types for the shapes above. No behavior.

Exports: constants `INVENTION_NODE_LOC_LIMIT = 120`, `INVENTION_MAX_DEPTH = 24`, `INVENTION_MAX_NODES = 4095`, `INVENTION_ROOT_ID = "1"`, `INVENTION_LEDGER_FORMAT = "rea.invention-ledger"`; `inventionText(maximum: number)` = `z.string().max(maximum).regex(/\S/u, "must contain non-whitespace text")`; schemas `inventionNodeIdSchema` (`/^1(?:\.[12]){0,24}$/u`), `inventionSourceSchema`, `inventionSourcesSchema` (1 to 32 sources), `inventionKnowledgeSchema`, `inventionDecisionSchema` (`z.discriminatedUnion("kind", …)` in the order split, atomic_fact, buildable, blocked), `inventionBuildFileSchema`, `inventionBuildSchema`, `inventionNodeSchema`, `inventionLedgerSchema`; types `InventionSource`, `InventionKnowledge`, `InventionDecision`, `InventionBuildFile`, `InventionBuild`, `InventionNode`, `InventionLedger` as `z.infer` of those schemas.

Bounds: every object is `z.strictObject`. `title` and `name` are `inventionText(200)`; `reference` is `inventionText(2000)`; `path` is `inventionText(1024)`; all other text is `inventionText(4000)`. `estimated_loc` is an integer 1 to `INVENTION_NODE_LOC_LIMIT`. `depends_on` holds at most 16 node ids. `sha256` matches `/^[0-9a-f]{64}$/u`. `loc`, `duration_ms` are integers ≥ 0; `build_id`, `attempts`, `revision` are integers ≥ 1. `files` and `test_files` hold at most 64 entries. `test_command` holds 1 to 64 non-empty strings. `exit_code` is an integer or null. `upstream_build_ids` holds at most 16 entries, each an integer ≥ 1 or null. `version` is `z.literal(1)`. `nodes` is `z.record(inventionNodeIdSchema, inventionNodeSchema)`, so parsing refuses an invalid key such as `toString` instead of a later check finding it. Zod 4 drops a `__proto__` key from records without reporting it. Do not add `.describe()` text here; the request schemas carry the advertised descriptions.

Test plan: a minimal valid ledger parses; node ids `1`, `1.2`, `1.1.2.1` pass and ``, `2`, `1.3`, `1.`, `1..2` fail; whitespace-only text fails; an unknown key fails; `estimated_loc` 121 fails; each of the four decision kinds parses and `kind: "reopen"` fails.

## 1.1.1.1.1.1.2 Tree shape — `src/domain/invention/inventionTreeShape.ts`

Pure arithmetic on node ids. Imports nothing.

Exports:

- `parentIdOf(id: string): string | null` — `"1"` → `null`; `"1.2.1"` → `"1.2"`.
- `childIdsOf(id: string): readonly [string, string]` — `"1.2"` → `["1.2.1", "1.2.2"]`.
- `depthOf(id: string): number` — `"1"` → 0; `"1.2.1"` → 2.
- `isWithinSubtree(rootId: string, id: string): boolean` — true when `id` equals `rootId` or lies below it. `"1.1"` does not contain `"1.10"`-like prefixes: compare whole segments.
- `precedesInPostOrder(a: string, b: string): boolean` — whether `a` is visited before `b` when children are visited before their parent and `.1` before `.2`. False when equal. A descendant precedes its ancestor; otherwise the first differing segment decides.
- `preOrder(nodes: Readonly<Record<string, unknown>>, rootId = "1"): string[]` — ids present in `nodes` at or below `rootId`, parent before children, `.1` before `.2`. A missing id ends that branch.
- `postOrder(nodes: Readonly<Record<string, unknown>>, rootId = "1"): string[]` — same set, children before parent.

Test plan: each function on the examples above; `preOrder`/`postOrder` on a seven-node tree and on a subtree root; `precedesInPostOrder` agrees with the index order of `postOrder` for every pair in that tree.

## 1.1.1.1.1.1 Model (glue) — `src/domain/invention/inventionModel.ts`

The ledger viewed as a tree: lookup, immutable revision and structural verification. Imports Ledger schema and Tree shape.

Exports:

- `type InventionRule = "unknown_node" | "knowledge_required" | "already_decided" | "not_decided" | "binary_split" | "trivial_split" | "depth_limit" | "node_limit" | "invalid_dependency" | "dependents_exist" | "decomposition_open" | "not_buildable" | "upstream_incomplete" | "files_required" | "loc_limit" | "file_owned_elsewhere" | "upstream_changed"`.
- `interface InventionViolation { readonly rule: InventionRule; readonly node_id: string; readonly message: string }`.
- `violation(rule: InventionRule, nodeId: string, message: string): Result<never, InventionViolation>`.
- `findNode(ledger: InventionLedger, nodeId: string): Result<InventionNode, InventionViolation>` — `unknown_node` when `Object.hasOwn(ledger.nodes, nodeId)` is false.
- `reviseLedger(ledger: InventionLedger, changed: readonly InventionNode[], removed: readonly string[] = []): InventionLedger` — a new ledger at `revision + 1` with `removed` ids dropped and each `changed` node stored under its `node_id`.
- `inventionLedgerProblems(ledger: InventionLedger): string[]` — structural problems in a schema-valid ledger, empty when sound: the root `1` exists; every record key equals its node's `node_id`; every non-root node's parent exists and is decided `split`; a `split` node has both children and any other node has none; at most `INVENTION_MAX_NODES` nodes; every `depends_on` id exists and precedes its node in post-order; no `build_id` exceeds `revision`.

Test plan: `findNode` hit and miss; `reviseLedger` leaves its input untouched, bumps the revision, adds, replaces and removes; a sound three-node ledger has no problems; one test per problem kind.

## 1.1.1.1.1.2.1.1 Understanding — `src/domain/invention/inventionUnderstanding.ts`

Depends on Model.

Exports:

- `startInvention(name: string, goal: string): InventionLedger` — revision 1 with the single root node `1`, titled `name`, with `goal`, and null knowledge, decision and build.
- `recordKnowledge(ledger: InventionLedger, nodeId: string, knowledge: InventionKnowledge): Result<InventionLedger, InventionViolation>` — stores or replaces the node's knowledge at the next revision; `unknown_node` when absent. Allowed in any state.

Test plan: the started ledger passes `inventionLedgerSchema` and has no `inventionLedgerProblems`; recording sets knowledge, bumps the revision and leaves the input ledger unchanged; recording again replaces; an unknown node is refused.

## 1.1.1.1.1.2.1.2 Decision (glue, reopened) — `src/domain/invention/inventionDecision.ts`

Depends on Model. Built first as one leaf, where clear code took 176 lines, so it was reopened and split. The rules below still describe `decideNode` as a whole, and the two children own the following parts of it:

- **1.1.1.1.1.2.1.2.1 Split rule**, `src/domain/invention/inventionSplitRule.ts`: exports `InventionChildInput`, `type InventionSplitInput = { readonly kind: "split"; readonly glue: string; readonly children: readonly InventionChildInput[] }`, and `splitNode(ledger, node, input): Result<InventionLedger, InventionViolation>`. It implements rule 4 for a node that already passed rule 3.
- **1.1.1.1.1.2.1.2.2 Leaf rules**, `src/domain/invention/inventionLeafRules.ts`: exports `reopenNode(ledger, node)` (rule 2) and `buildableNode(ledger, node, decision)` (rule 5), each returning the same `Result`.
- **Glue**, `inventionDecision.ts`: exports `InventionDecisionInput` (`InventionSplitInput | Exclude<InventionDecision, { kind: "split" }> | { readonly kind: "reopen" }`) and `decideNode`. It applies rules 1 and 3 itself, dispatches to the children, and stores `atomic_fact` and `blocked` decisions directly (rule 6). It re-exports `InventionChildInput` for its consumers.

Each child has its own test file that calls its export directly. The glue keeps the full `decideNode` test suite.

Exports:

- `interface InventionChildInput { readonly title: string; readonly goal: string }`.
- `type InventionDecisionInput = { readonly kind: "split"; readonly glue: string; readonly children: readonly InventionChildInput[] } | Exclude<InventionDecision, { kind: "split" }> | { readonly kind: "reopen" }`.
- `decideNode(ledger: InventionLedger, nodeId: string, input: InventionDecisionInput): Result<InventionLedger, InventionViolation>`.

Rules, checked in this order:

1. `unknown_node` when the node is absent.
2. `reopen`: `not_decided` when the node has no decision. `dependents_exist` when a node that would remain names, in `depends_on`, a node strictly below this one. Otherwise clear this node's decision and build and remove every node strictly below it.
3. Any other kind: `knowledge_required` when knowledge is null; `already_decided` when a decision exists (the message says to reopen first).
4. `split`: `binary_split` unless there are exactly two children. `trivial_split` when the two titles match each other or either matches the parent's title, comparing trimmed, lower-cased text with runs of whitespace collapsed. `depth_limit` when `depthOf(nodeId) >= INVENTION_MAX_DEPTH`. `node_limit` when the ledger would exceed `INVENTION_MAX_NODES`. Otherwise store `{ kind: "split", glue }` and add the two children with null knowledge, decision and build.
5. `buildable`: `invalid_dependency` when a `depends_on` id is absent, repeated, or does not precede this node in post-order. Otherwise store the decision.
6. `atomic_fact`, `blocked`: store the decision.

Every accepted change is one `reviseLedger` call.

Test plan: one test per rule; a split adds `N.1` and `N.2` with the given titles and goals; reopening a split removes the whole subtree and allows a new decision; a dependency on an earlier leaf is accepted and one on a later node, on itself or on an ancestor is refused; results pass `inventionLedgerProblems`.

## 1.1.1.1.1.2.2.1 Status — `src/domain/invention/inventionStatus.ts`

Depends on Model. Derives state; stores nothing.

Exports:

- `INVENTION_NODE_STATUSES = ["needs_knowledge", "needs_decision", "blocked", "waiting", "ready_to_build", "complete"] as const` and `type InventionNodeStatus = (typeof INVENTION_NODE_STATUSES)[number]`.
- `upstreamIdsOf(node: InventionNode): readonly string[]` — the two child ids for a `split` node, `depends_on` for a `buildable` node, otherwise empty.
- `passingBuildId(node: InventionNode): number | null` — `build_id` when the node's build passed, otherwise null.
- `inventionStatuses(ledger: InventionLedger): ReadonlyMap<string, InventionNodeStatus>` — every node's status, computed in one post-order pass.
- `decompositionClosed(statuses: ReadonlyMap<string, InventionNodeStatus>): boolean` — no node is `needs_knowledge` or `needs_decision`.

Status of a node, first match wins: no knowledge → `needs_knowledge`; no decision → `needs_decision`; `blocked` → `blocked`; `atomic_fact` → `complete`; any upstream node not `complete` → `waiting`; its build passed and `build.upstream_build_ids` equals the upstream nodes' current `passingBuildId` values in `upstreamIdsOf` order → `complete`; otherwise `ready_to_build`.

Test plan: one test per status; a split node becomes `ready_to_build` only when both children are complete; a parent built against child build 5 returns to `ready_to_build` when the child's passing build id becomes 9; a buildable leaf waits for an incomplete dependency; an atomic-fact upstream contributes null.

## 1.1.1.1.1.2.2.2 Build rules (glue, reopened) — `src/domain/invention/inventionBuild.ts`

Depends on Model and Status. Built first as one leaf, where clear code took 168 lines, so it was reopened and split. The behavior below describes the whole node. The children own these parts:

- **1.1.1.1.1.2.2.2.1 Build admission**, `src/domain/invention/inventionBuildAdmission.ts`: `admitBuild` and `upstreamClosure`.
- **1.1.1.1.1.2.2.2.2 Build file rules**, `src/domain/invention/inventionBuildFileRules.ts`: `checkBuildFiles`, and `sumBuildLoc(files: readonly InventionBuildFile[]): number`, which the glue also uses.
- **Glue**, `inventionBuild.ts`: `InventionBuildOutcome` and `recordBuild`. It re-exports `admitBuild`, `checkBuildFiles` and `upstreamClosure`, so consumers of Build rules import from `inventionBuild.ts` as before.

Each child has its own test file that calls its exports directly. The glue keeps the `recordBuild` tests.

Exports:

- `interface InventionBuildOutcome { readonly passed: boolean; readonly files: readonly InventionBuildFile[]; readonly test_files: readonly InventionBuildFile[]; readonly test_command: readonly string[]; readonly exit_code: number | null; readonly duration_ms: number }`.
- `admitBuild(ledger: InventionLedger, nodeId: string): Result<InventionNode, InventionViolation>` — `unknown_node`; `decomposition_open` while any node needs knowledge or a decision (the message gives the count); `not_buildable` when the node is an atomic fact or blocked; `upstream_incomplete` when its status is `waiting` (the message lists the incomplete upstream ids). `ready_to_build` and `complete` nodes are admitted, so a built node can be verified again.
- `checkBuildFiles(ledger: InventionLedger, nodeId: string, files: readonly InventionBuildFile[]): Result<null, InventionViolation>` — `files_required` when a `buildable` node has no files; `loc_limit` when the files' `loc` sum exceeds `INVENTION_NODE_LOC_LIMIT` (the message gives the sum and the limit); `file_owned_elsewhere` when a path appears in another node's `build.files`.
- `recordBuild(ledger: InventionLedger, nodeId: string, outcome: InventionBuildOutcome): Result<InventionLedger, InventionViolation>` — repeats `admitBuild` and `checkBuildFiles`, then stores the build at the next revision: `build_id` is that new revision, `attempts` is one more than before, `loc` is the files' sum, `upstream_build_ids` are the upstream nodes' current `passingBuildId` values. A failed outcome is recorded too.
- `upstreamClosure(ledger: InventionLedger, nodeId: string): string[]` — every node the given node's verification rests on: its upstream nodes and theirs, transitively, each once, excluding itself.

Test plan: one test per rule; recording a passing leaf makes it `complete` and a failing one leaves it `ready_to_build` with `attempts` 2 on the second try; after both leaves pass, the parent is admitted and its record holds both child build ids; `upstreamClosure` of a root over a split with a dependency returns each node once.

## 1.1.1.1.1.2 Rules (glue) — `src/domain/invention/inventionNextAction.ts`

Joins the top-down and bottom-up rules into one answer: what to do next. Imports Status and Tree shape.

Exports:

- `INVENTION_ACTIONS = ["record_knowledge", "decide", "build", "resolve_blocked", "complete"] as const` and `type InventionActionKind`.
- `interface InventionNextAction { readonly action: InventionActionKind; readonly node_id: string; readonly title: string; readonly goal: string; readonly guidance: string }`.
- `nextInventionAction(ledger: InventionLedger, statuses: ReadonlyMap<string, InventionNodeStatus>): InventionNextAction`.
- `buildFrontier(ledger: InventionLedger, statuses: ReadonlyMap<string, InventionNodeStatus>): string[]` — the `ready_to_build` nodes in post-order; empty while decomposition is open.

Selection: the first node in pre-order that is `needs_knowledge` (→ `record_knowledge`) or `needs_decision` (→ `decide`); otherwise the first of `buildFrontier` (→ `build`); otherwise `complete` on the root when the root is complete; otherwise the first `blocked` node in pre-order (→ `resolve_blocked`).

Guidance text, one per action:

- `record_knowledge`: "Gather what is known about this node, then call record_invention_knowledge with what it is, what it does and how it works or will be built. Cite every source and mark it observed, derived or inferred."
- `decide`: "Call decide_invention_node. Split the node into exactly two smaller parts and state the glue that joins them, or stop: atomic_fact when it already exists or is already true, buildable when one class or algorithm within 120 non-blank lines realizes it, blocked when a named constraint forbids it."
- `build`: "Write this node's code and its test, then call submit_invention_build. A buildable leaf is one unit within 120 non-blank lines. A split node is the glue that joins its two built children, with a test that exercises them together."
- `resolve_blocked`: "Every remaining path waits on this blocked node. Lift its named constraint, reopen the node with decide_invention_node and decide again. A constraint that cannot be lifted bounds the invention."
- `complete`: "Every node is built and verified. The invention is complete."

Test plan: a fresh ledger asks for knowledge on the root, then a decision; after a split it asks for the first child's knowledge before the second's; with decomposition closed it asks to build the first leaf and the frontier lists every unbuilt leaf; a leaf with an unbuilt dependency is absent from the frontier; a fully built tree is `complete`; a tree whose only unfinished leaf is blocked asks to resolve it.

## 1.1.1.1.1 Method (glue) — `src/domain/invention/inventionMethod.ts`

One reducer over the three rule modules. Imports Understanding, Decision and Build rules.

Exports:

- `type InventionCommand = { readonly kind: "record_knowledge"; readonly node_id: string; readonly knowledge: InventionKnowledge } | { readonly kind: "decide"; readonly node_id: string; readonly decision: InventionDecisionInput } | { readonly kind: "record_build"; readonly node_id: string; readonly outcome: InventionBuildOutcome }`.
- `applyInventionCommand(ledger: InventionLedger, command: InventionCommand): Result<InventionLedger, InventionViolation>`.

Test plan (the integration test of the method): from `startInvention`, drive a three-node invention to `complete` through commands only, asserting `nextInventionAction` at each step; a build before decomposition closes is refused with `decomposition_open`; rebuilding a leaf after the root was built returns the root to `ready_to_build`; every intermediate ledger has no `inventionLedgerProblems`.

## 1.1.1.1.2.1.1 Requests — `src/domain/invention/inventionRequests.ts`

Advertised input schemas for the five tools. Depends on Ledger schema; imports `absoluteLocalPathStringSchema` and `localPathStringSchema` from `src/domain/localPath.ts`. Every field carries `.describe()` text written for an agent choosing arguments.

Exports: `startInventionInputSchema`, `recordInventionKnowledgeInputSchema`, `decideInventionNodeInputSchema`, `submitInventionBuildInputSchema`, `inspectInventionInputSchema`, and the type `SubmitInventionBuildInput = z.output<typeof submitInventionBuildInputSchema>`.

Every schema is a `z.strictObject` whose first field is `workspace: absoluteLocalPathStringSchema` ("Absolute path of the invention's workspace directory. Its files live there and its ledger is .ia/invention.json inside it.").

- start: `name` (`inventionText(200)`), `goal` (`inventionText(4000)`).
- record knowledge: `node_id`, `what_it_is`, `what_it_does`, `sources`.
- decide: `node_id`, `decision` = `z.discriminatedUnion("kind", […])` of `split` (`glue`, `children`: an array of exactly two `{ title, goal }` strict objects, written `z.array(child).length(2)`, not a tuple), `atomic_fact` (`statement`, `sources`), `buildable` (`interface`, `approach`, `test_plan`, `estimated_loc`, `depends_on` defaulting to `[]`), `blocked` (`constraint`, `unblock_condition` nullable, defaulting to `null`) and `reopen` (no other field).
- submit build: `node_id`, `files` and `test_files` (arrays of at most 64 `localPathStringSchema.max(1024)` paths relative to the workspace, each defaulting to `[]`), `test_command` (1 to 64 strings of 1 to 4096 characters; the first is the executable, no shell), `timeout_ms` (integer 1000 to 3 600 000, default 300 000).
- inspect: `view` (`"summary" | "tree" | "node"`, default `"summary"`), `node_id` optional, `verify_files` (boolean, default `false`).

Test plan: one valid request per schema parses, with defaults applied; a relative workspace is refused; three children are refused; an unknown decision kind is refused; `z.toJSONSchema` succeeds for all five schemas.

## 1.1.1.1.2.1.2 Results — `src/domain/invention/inventionResults.ts`

The one output shape every tool returns. Depends on Ledger schema, Status and Rules.

Exports:

- `inventionRowSchema` — strict `{ node_id, title, kind: "undecided" | "split" | "atomic_fact" | "buildable" | "blocked", status (z.enum(INVENTION_NODE_STATUSES)), loc: integer ≥ 0 or null }`.
- `inventionTestRunSchema` — strict `{ exit_code: integer or null, duration_ms: integer ≥ 0, timed_out: boolean, output_tail: string }`.
- `inventionBuildReportSchema` — the test run fields plus `passed: boolean` and `loc: integer ≥ 0`.
- `inventionResultSchema` — strict `{ name: string, revision: integer, phase: "decomposing" | "building" | "blocked" | "complete", progress, next, ready_to_build: string[], node?: row, build?: build report, rows?: row[], detail?: { node: inventionNodeSchema, parent_glue: string | null, upstream: row[] }, modified_nodes?: string[] }`, where `progress` is strict `{ nodes, leaves, max_depth, needs_knowledge, needs_decision, blocked, waiting, ready_to_build, complete, estimated_loc, built_loc }` (integers ≥ 0) and `next` is strict `{ action (z.enum(INVENTION_ACTIONS)), node_id, title, goal, guidance }`.
- Types `InventionRow`, `InventionTestRun`, `InventionBuildReport`, `InventionResult` as `z.infer`.

Test plan: a full result with every optional member parses; one without them parses; an unknown status, an unknown key and a negative count are refused; `z.toJSONSchema(inventionResultSchema)` succeeds.

## 1.1.1.1.2.1.2.1 Decomposition tool texts — `src/contracts/invention/inventionDecompositionToolTexts.ts`

The description and examples for `start_invention`, `record_invention_knowledge` and `decide_invention_node`. Depends on Requests for its tests only. Exports the constants `START_INVENTION_TEXT`, `RECORD_INVENTION_KNOWLEDGE_TEXT` and `DECIDE_INVENTION_NODE_TEXT`, each written `{ description, examples } as const satisfies Pick<ToolContract, "description" | "examples">`, with `ToolContract` taken from `src/contracts/toolContractTypes.ts`. Each description states, in this order, what the call does, what it refuses and what it returns. `decide_invention_node`'s description names the five kinds and the stopping rule: a leaf is an atomic fact, one unit within 120 non-blank lines, or blocked by a named constraint. Give one or two examples per tool. Every example uses the workspace `/work/ia-demo`.

Test plan: every example parses with its tool's request schema; each description is non-empty; the decide description mentions all five kinds.

## 1.1.1.1.2.1.2.2 Build tool texts — `src/contracts/invention/inventionBuildToolTexts.ts`

The same for `submit_invention_build` and `inspect_invention`. It exports `SUBMIT_INVENTION_BUILD_TEXT` and `INSPECT_INVENTION_TEXT`, written the same way and independent of its sibling. The submit description must say that the call runs the caller's test command in the workspace without a shell and with the user's permissions, that it is not a sandbox, that it counts non-blank lines itself, and that a failed test is a successful call whose `build.passed` is false. The inspect description names the three views and `verify_files`.

Test plan: every example parses with its tool's request schema; the submit description contains `no shell`, `not a sandbox` and `build.passed`.

## 1.1.1.1.2.1 Workflow contracts (glue) — `src/contracts/invention/inventionToolContracts.ts`

Binds the request schemas, the result schema and the tool texts into five named tool contracts. Its children are Schemas (Requests and Results) and Tool texts. As first planned, this glue also held every description and example, about 130 lines, so a level was inserted below it. Read `src/contracts/guidedWorkflowSchemas.ts`, `src/contracts/toolContractTypes.ts` and the `guided_workflows` entry of `src/contracts/applicationToolContracts.ts` first. The effect audit entries in `src/contracts/toolEffects.ts` already exist.

Exports: `INVENTION_TOOL_CONTRACTS`, written `[…] as const satisfies readonly ToolContract[]`, in table order. Each entry is `{ name, ...toolContractMetadata(name), kind: "application", description: TEXT.description, inputSchema, outputSchema: inventionResultSchema, examples: TEXT.examples }`. Write each name as a string literal, so that `toolContract(name)` keeps exact types. Never index a contract array by position: a lint rule forbids it, so look contracts up by name.

Test plan: names are the five in the table, in order; every example parses with its contract's input schema; every contract's `outputSchema` is `inventionResultSchema`; only `inspect_invention` has `annotations.readOnlyHint` true.

## 1.1.1.1.2.2.1 Projection (glue) — `src/domain/invention/inventionProjection.ts`

Turns a ledger into the result shape. Depends on Results and Rules, and imports Status, Tree shape and Model. Estimated above 90 lines, so it was split before building. Statuses are computed once, by the caller of the leaves:

- **1.1.1.1.2.2.1.1 Progress**, `src/domain/invention/inventionProgress.ts`: `inventionPhase(ledger, statuses): InventionResult["phase"]` and `inventionProgress(ledger, statuses): InventionResult["progress"]`, following the Phase and Progress rules below. It uses `buildFrontier` from Rules and `depthOf` from Tree shape.
- **1.1.1.1.2.2.1.2 Rows**, `src/domain/invention/inventionRows.ts`: `inventionRow(ledger, statuses, nodeId): InventionRow` (assumes the node exists), `inventionRows(ledger, statuses, rootId = "1"): InventionRow[]` and `inventionDetail(ledger, statuses, nodeId): Result<NonNullable<InventionResult["detail"]>, InventionViolation>`, following the rules below.
- **Glue**: `projectInvention(ledger, extras?)` computes `inventionStatuses(ledger)` once, combines Progress with `nextInventionAction` and the first 32 ids of `buildFrontier`, and re-exports the three Rows functions. The service passes its own `inventionStatuses(ledger)` to the Rows functions.

The original single-node description follows; its signatures without `statuses` are superseded by the ones above.

Exports:

- `inventionRows(ledger: InventionLedger, rootId?: string): InventionRow[]` — one row per node at or below `rootId` (default: the root) in pre-order. `kind` is the decision kind or `"undecided"`; `loc` is the build's `loc` or null.
- `inventionDetail(ledger: InventionLedger, nodeId: string): Result<NonNullable<InventionResult["detail"]>, InventionViolation>` — the node, its parent's glue (null for the root) and a row per upstream node.
- `projectInvention(ledger: InventionLedger, extras?: Pick<InventionResult, "node" | "build" | "rows" | "detail" | "modified_nodes">): InventionResult` — name, revision, phase, progress, next action and the first 32 ids of the build frontier, plus only those `extras` keys that are present. Never emit a key whose value is `undefined`.

Phase: `decomposing` while decomposition is open; `complete` when the root is complete; `blocked` when the frontier is empty and the root is not complete; otherwise `building`. Progress: `leaves` counts nodes without children; `max_depth` is the deepest node's depth; `estimated_loc` sums `estimated_loc` over buildable nodes; `built_loc` sums `build.loc` over `complete` nodes.

Test plan: a fresh ledger projects phase `decomposing` with the root awaiting knowledge; a built three-node tree projects `complete` with `built_loc` equal to the sum; a tree whose only open leaf is blocked projects `blocked`; `extras` appear verbatim and absent ones leave no key; every projection passes `inventionResultSchema`.

## 1.1.1.1.2.2.2 Build verification (glue) — `src/application/invention/InventionBuildWorkflow.ts`

Verifies one node's build through a probe port. Depends on Build rules, Requests and Results. Must not import from `src/invention`. Estimated above 90 lines, so it was split before building:

- **1.1.1.1.2.2.2.1 Change detection**, `src/application/invention/InventionBuildChanges.ts`: the `InventionBuildProbe` interface and `changedBuildNodes`, as specified below.
- **1.1.1.1.2.2.2.2 Verdict**, `src/application/invention/InventionBuildVerdict.ts`: the `InventionBuildVerification` interface and a pure `buildVerdict(input: { readonly files: readonly InventionBuildFile[]; readonly test_files: readonly InventionBuildFile[]; readonly test_command: readonly string[]; readonly run: InventionTestRun }): InventionBuildVerification`. `passed` is `run.exit_code === 0 && !run.timed_out`. The report is the run plus `passed` and `loc` (`sumBuildLoc(files)` from Build rules).
- **Glue**: `verifyInventionBuild`, which runs the steps below through the two children and re-exports `InventionBuildProbe`, `changedBuildNodes` and `InventionBuildVerification`.

Each child is tested directly. The glue keeps the step tests that use an in-memory probe.

Exports:

- `interface InventionBuildProbe { measure(workspace: string, paths: readonly string[], operation: string): Promise<Result<readonly InventionBuildFile[], AnalysisError>>; runTest(workspace: string, command: readonly string[], timeoutMs: number, signal?: AbortSignal): Promise<Result<InventionTestRun, AnalysisError>> }`.
- `interface InventionBuildVerification { readonly outcome: InventionBuildOutcome; readonly report: InventionBuildReport }`.
- `changedBuildNodes(probe: InventionBuildProbe, workspace: string, ledger: InventionLedger, nodeIds: readonly string[]): Promise<string[]>` — of the given nodes, those with a passing build whose recorded `files` or `test_files` no longer measure to the recorded `sha256`. A file that cannot be measured counts as changed.
- `verifyInventionBuild(probe: InventionBuildProbe, ledger: InventionLedger, request: SubmitInventionBuildInput, signal?: AbortSignal): Promise<Result<InventionBuildVerification, AnalysisError | InventionViolation>>`.

Steps, stopping at the first failure: `admitBuild`; measure `request.files`, then `request.test_files`; `checkBuildFiles`; `changedBuildNodes` over `upstreamClosure` — any result is an `upstream_changed` violation naming those nodes and saying to rebuild them first; `runTest`. The build passed when the exit code is 0 and the run did not time out. The operation name passed to the probe is `"submit_invention_build"`. `AnalysisError` is imported from `src/domain/analysisErrorBase.ts`.

Test plan, with an in-memory probe: a passing run yields an outcome with `passed` true and a matching report; a non-zero exit and a timeout each yield `passed` false; a refused admission, a 121-line file and a changed upstream file each stop before the test runs (assert the probe's `runTest` was not called); a probe failure is returned unchanged.

## 1.1.1.1.2.2 Workflow steps (glue, added in wave 6) — `src/application/invention/InventionInspection.ts`

Joins Projection and Build verification into the read-only inspect workflow. It was planned with no glue, and was given this one so that Service core stays small.

Exports `inspectInventionLedger(probe: InventionBuildProbe, ledger: InventionLedger, request: InspectInventionRequest): Promise<Result<InventionResult, AnalysisError | InventionViolation>>`, where `InspectInventionRequest = z.output<typeof inspectInventionInputSchema>` (also exported, as a type).

- `summary`: `projectInvention(ledger)`.
- `tree`: adds `rows`, from `inventionRows(ledger, statuses, node_id ?? "1")`. An unknown `node_id` is the `unknown_node` violation from `findNode`.
- `node`: requires `node_id`. A missing one is `new AnalysisInputError("inspect_invention", { userMessage: "view node needs node_id." }, [{ path: ["node_id"], reason: "missing_argument" }])`. Otherwise adds `detail`, from `inventionDetail`, passing its violation through.
- With `verify_files`, adds `modified_nodes`: `changedBuildNodes(probe, request.workspace, ledger, postOrder(ledger.nodes))`.

Statuses are computed once with `inventionStatuses(ledger)`.

Test plan, with an in-memory probe: each view's keys; `tree` under a subtree root; `node` without `node_id` is an input error on `["node_id"]`; an unknown `node_id` is `unknown_node`; with `verify_files`, a node whose recorded digest no longer matches appears in `modified_nodes`, and the key is absent without the flag; every result passes `inventionResultSchema`.

## 1.1.1.1.2 Workflow parts (glue, added in wave 6) — `src/application/invention/InventionServiceSupport.ts`

The plumbing that each service method shares. It joins the request contracts with the workflow ports, and it was given to this no-glue split for the same reason as above.

Exports:

- `interface InventionLedgerStore { read(workspace: string, operation: string): Promise<Result<InventionLedger | null, AnalysisError>>; write(workspace: string, ledger: InventionLedger, operation: string): Promise<Result<null, AnalysisError>> }`.
- `parseInventionRequest<Schema extends z.ZodType>(schema: Schema, input: unknown, operation: string): Result<z.output<Schema>, AnalysisError>`. An invalid request becomes `analysisInputErrorFromIssues(operation, issues, input)` from `src/domain/inputIssueProjection.ts`.
- `violationError(operation: string, violation: InventionViolation): AnalysisInputError`, which builds `new AnalysisInputError(operation, { userMessage: violation.message, conformsToInputContract: true }, [{ path: ["node_id"], reason: "invalid_value" }])`.
- `loadInventionLedger(store, workspace, operation): Promise<Result<InventionLedger, AnalysisError>>`. If the workspace has no ledger, it returns an `AnalysisInputError` whose message says the workspace has no invention and that `start_invention` must be called first.
- `class WorkspaceQueue` with `run<T>(workspace: string, task: () => Promise<T>): Promise<T>`. Tasks for one workspace run one at a time, in arrival order, and a failing task does not block the next one. A workspace's entry is dropped once its queue is empty.

Test plan: a valid request parses with defaults applied; an invalid one yields an `AnalysisInputError` with issues; `violationError` carries the message and the `node_id` issue; `loadInventionLedger` passes a ledger through and refuses `null` with the start hint; two tasks queued on one workspace never overlap (record the start and end order) while tasks on two workspaces can; a rejected task does not block the next.

## 1.1.1.2.1 Ledger commits — `src/application/invention/InventionLedgerCommits.ts`

The read-apply-write path shared by the changing tools. Depends on Foundations: Method, Projection, Status and Service support.

Exports:

- `interface InventionServiceContext { readonly store: InventionLedgerStore; readonly probe: InventionBuildProbe; readonly queue: WorkspaceQueue }`.
- `interface InventionScope { readonly operation: string; readonly workspace: string }`.
- `commitLedger(context, scope, ledger, change: { readonly node_id: string; readonly build?: InventionResult["build"] })`: writes the ledger and returns `projectInvention(ledger, { node: inventionRow(...), build? })`.
- `applyAndCommit(context, scope, change: { readonly ledger: InventionLedger; readonly command: InventionCommand; readonly build?: InventionResult["build"] })`: applies the command, maps a violation through `violationError` without writing, and otherwise commits.
- `changeInWorkspace(context, scope, command)`: inside `queue.run`, loads with `loadInventionLedger`, then calls `applyAndCommit`.
- `startInWorkspace(context, request: { readonly workspace: string; readonly name: string; readonly goal: string })`: inside `queue.run`, reads the store. If a ledger already exists it refuses with an `AnalysisInputError` on `["workspace"]` that names the existing invention and says to inspect it or choose another workspace. Otherwise it commits `startInvention(name, goal)` with the root's row.

Each export returns `Promise<Result<InventionResult, AnalysisError>>`. Test plan, with an in-memory store: start then start again; a refused command writes nothing; a knowledge change returns the node's row and bumps the revision; two concurrent changes on one workspace both land.

## 1.1.1.2.2 Build submission — `src/application/invention/InventionBuildSubmission.ts`

Depends on Ledger commits (`applyAndCommit` and the two context types), Build verification and Inspection.

Exports:

- `submitBuildInWorkspace(context, request: SubmitInventionBuildInput, signal?)`. Steps:
  1. Load the ledger.
  2. Call `verifyInventionBuild` outside the queue. An `InventionViolation` maps through `violationError`; an `AnalysisError` passes through.
  3. Inside `queue.run`: reload; apply the race check from Service core (a changed `passingBuildId` for any node in `upstreamClosure(fresh, node_id)` refuses with `upstream_changed` and writes nothing); then `applyAndCommit` with `record_build` and `build: report`.
- `inspectInWorkspace(context, request: InspectInventionRequest)`: loads the ledger, calls `inspectInventionLedger`, and maps a violation the same way.

A violation is told apart from an `AnalysisError` by `failure instanceof Error`. `AnalysisError` extends `Error`; a violation is a plain object.

Test plan, with an in-memory store and probe: a passing leaf build is recorded and becomes `complete`; a failing test is `ok` with `build.passed` false and records the attempt; a refused admission writes nothing and the test never runs; the race case (the probe's `runTest` writes a higher child `build_id` into the store before resolving) is refused with `upstream_changed` and the store stays as `runTest` left it; `inspect` maps an unknown node to an input error.

## 1.1.1 Service core (glue) — `src/application/invention/InventionService.ts`

Parses each request, loads the ledger, applies the method, stores the ledger and projects the result. Built first as one file of 231 lines, so a level was inserted: Foundations (Method and Workflow parts) and Service workflows (Ledger commits and Build submission). The glue is now a thin class. It holds an `InventionServiceContext`, and each method parses its request with `parseInventionRequest` and delegates: `start` to `startInWorkspace`; `recordKnowledge` and `decide` to `changeInWorkspace` with the matching command; `submitBuild` to `submitBuildInWorkspace`; `inspect` to `inspectInWorkspace`. It re-exports `InventionLedgerStore` as a type. Estimated at about 95 lines. The behavior below describes the whole node, and the two leaves above own its parts.

Exports:

- `class InventionService` with `constructor(store: InventionLedgerStore, probe: InventionBuildProbe)` and methods `start(input: unknown)`, `recordKnowledge(input: unknown)`, `decide(input: unknown)`, `submitBuild(input: unknown, signal?: AbortSignal)`, `inspect(input: unknown)`, each returning `Promise<Result<InventionResult, AnalysisError>>`.

Behavior:

- Operation names are the MCP tool names. Invalid input becomes `analysisInputErrorFromIssues(operation, issues, input)` from `src/domain/inputIssueProjection.ts`.
- A violation becomes `new AnalysisInputError(operation, { userMessage: violation.message, conformsToInputContract: true }, [{ path: ["node_id"], reason: "invalid_value" }])`.
- `start` refuses a workspace that already holds a ledger (the message names the existing invention and says to inspect it or choose another workspace). Every other method refuses a workspace without one (the message says to call `start_invention` first).
- Read-modify-write sections for one workspace run one at a time within this process (a promise chain keyed by workspace).
- `submitBuild` verifies against the ledger as loaded, outside that section, then reloads inside it and applies `record_build` to the fresh ledger. Before recording, it compares `passingBuildId` for every node in `upstreamClosure(fresh, node_id)` between the loaded and the fresh ledger. If any differs, the build is refused with `violationError(operation, { rule: "upstream_changed", node_id, message: "An upstream node was rebuilt while this build ran; submit it again." })` and nothing is recorded. Without this check, a parallel builder rebuilding a child could let the parent record a child build its test never saw. The result carries `node` (the node's row) and `build` (the report). A failed test is `ok` with `build.passed` false.
- `recordKnowledge` and `decide` return the affected node's row as `node`. After a `reopen` or any other decision the row is that of `node_id`.
- `inspect`: `summary` returns the bare projection; `tree` adds `rows` for `node_id` or the root; `node` requires `node_id` (a missing one is an input error on path `["node_id"]`) and adds `detail`. With `verify_files`, `modified_nodes` lists `changedBuildNodes` over every node.

Test plan, with an in-memory store and probe: the full lifecycle of a three-node invention reaches phase `complete`; starting twice is refused; any call before `start` is refused; malformed input yields an `AnalysisInputError` with issues; a rule violation yields an `AnalysisInputError` whose `userMessage` is the violation's message and leaves the stored ledger unchanged; a failing test is `ok` with `build.passed` false; two concurrent `recordKnowledge` calls both land (final revision is start + 2); a submit whose upstream child is rebuilt between verification and recording is refused with `upstream_changed` and records nothing (simulate this with a probe whose `runTest` rebuilds the child through the service before it resolves); `inspect` returns each view; `verify_files` reports a node whose file digest changed.

## 1.1.2.1 Ledger file — `src/invention/InventionLedgerFile.ts`

Stores the ledger as JSON in the workspace. Depends on Model. Satisfies `InventionLedgerStore` structurally; do not import it.

Exports:

- `inventionLedgerPath(workspace: string): string` — `join(workspace, ".ia", "invention.json")`.
- `class InventionLedgerFile` with `read(workspace: string, operation: string): Promise<Result<InventionLedger | null, AnalysisError>>` and `write(workspace: string, ledger: InventionLedger, operation: string): Promise<Result<null, AnalysisError>>`.

`read`: a missing file is `ok(null)`. Any other read failure, invalid JSON, a schema failure or a non-empty `inventionLedgerProblems` is an `AnalysisInputError(operation, { userMessage })` whose message names the ledger path and the first problem. `write`: the workspace must already be a directory (otherwise an `AnalysisInputError` saying so); create `.ia` if needed and write `JSON.stringify(ledger, null, 2)` plus a newline with `write-file-atomic` (already a dependency). A write failure is an `AnalysisInputError` naming the path and the error code.

Test plan, in a `createTestTempDirectory` workspace: read before any write is `ok(null)`; write then read round-trips; invalid JSON, a schema-invalid file and a structurally unsound ledger are each refused with the path in the message; writing into a missing workspace is refused and creates nothing.

## 1.1.2.2.1 Build files — `src/invention/InventionBuildFiles.ts`

Measures caller-named files. Depends on Ledger schema.

Exports:

- `countNonBlankLines(text: string): number` — lines holding at least one non-whitespace character.
- `measureInventionFiles(workspace: string, paths: readonly string[], operation: string): Promise<Result<readonly InventionBuildFile[], AnalysisError>>`.

For each path, in order: resolve it against the workspace; take `realpath` of both; refuse a file outside the real workspace (use `isPathWithinRoot` from `src/domain/localPath.ts`), a path that is not a regular file, a file larger than 4 MiB, or a path listed twice. Report `path` as the POSIX-separated path relative to the real workspace, `sha256` as the lowercase hex digest of the bytes, and `loc` as `countNonBlankLines` of the UTF-8 text. Every refusal is an `AnalysisInputError(operation, { userMessage })` naming the path and the reason. An empty `paths` is `ok([])`.

Test plan, in a temporary directory: line counting over blank, whitespace-only, CRLF and unterminated last lines; a file measures to a known digest and count; `./a/../a/x.ts` reports `a/x.ts`; a missing file, a directory, `../outside.ts`, a symlink that leaves the workspace and a duplicate are each refused.

## 1.1.2.2.2 Test command — `src/invention/InventionTestCommand.ts`

Runs the caller's test command. Depends on Results. Read `src/desktop/TaskReaderProcess.ts` and `src/process/OwnedCommand.ts` first and use `runOwnedCommand` the same way, with `cwd` set to the workspace.

Exports:

- `runInventionTest(workspace: string, command: readonly string[], timeoutMs: number, signal?: AbortSignal): Promise<Result<InventionTestRun, AnalysisError>>`.

The first element is the executable and the rest its arguments; no shell. A normal exit, zero or not, is `ok` with its `exit_code`, `timed_out` false. A timeout is `ok` with `exit_code` null and `timed_out` true. `duration_ms` is the rounded elapsed time. `output_tail` is the last 4000 characters of standard output followed by standard error, from at most 256 KiB retained per stream. Caller cancellation is `err(new AnalysisCancelledError("submit_invention_build", { cause }))`. Any other failure, such as an executable that cannot be started, is `err(new AnalysisInputError("submit_invention_build", { userMessage }))` naming the executable and the reason.

Test plan, using `process.execPath`: `-e "process.exit(0)"` gives exit 0; `-e "process.exit(3)"` gives exit 3; printed text appears in `output_tail`; the working directory is the workspace; a 200 ms timeout on a sleeping script reports `timed_out`; a nonexistent executable is an `AnalysisInputError`; an aborted signal is an `AnalysisCancelledError`.

## 1.1 Engine (glue) — `src/composition/invention.ts`

Exports `createInventionService(): InventionService` — a service over `new InventionLedgerFile()` and `{ measure: measureInventionFiles, runTest: runInventionTest }`.

Test plan, `tests/boundary/invention/inventionEngine.test.ts`. It goes in the `boundary` project because it touches the real filesystem and launches real processes, which the lint rule for `tests/composition` forbids, so run it with `npm run test:focused`. In a `createTestTempDirectory` workspace, drive a three-node invention to `complete` with real files, real digests and `process.execPath` as the test command; then edit a leaf's file and see `inspect` with `verify_files` report it and the parent's rebuild refused with `upstream_changed`.

## 1.2.1 MCP registration — `src/server/registerInventionTools.ts`

Read `src/server/registerGuidedWorkflowTool.ts` and its test first. Depends on Engine and Workflow contracts.

Exports `registerInventionTools(server: EvidenceMcpServer, service: InventionService): void`. Iterate `INVENTION_TOOL_CONTRACTS` directly instead of `toolContract(name)`, so this node does not depend on registry wiring. Registration has no catalog dependency, and with no family filter every registered tool is advertised. For each of the five contracts: `server.registerTool(contract.name, applicationToolRegistrationOptions(contract), handler)` where the handler passes the raw input to the service method in the table and returns `server.delivery.toCallToolResult(result, contract)`. `submit_invention_build` passes `context.mcpReq.signal`.

Test plan, `src/server/registerInventionTools.test.ts`, with the in-memory MCP fixture and a service over an in-memory store and probe: all five tools are listed; `start_invention` then `inspect_invention` return structured content that passes `inventionResultSchema`; a rule violation is an error result carrying the violation's message. The error result also carries the rule as data: `decide_invention_node` before any knowledge yields an error whose structured content contains `rule: "knowledge_required"` (R10).

## 1.2.2.1 CLI commands — `src/cli/inventionCommands.ts`

Read `src/cli/guidedWorkflowCommands.ts` and `src/cli/staticObservedEndpointsCommand.ts` first. Depends on Engine. The names already exist in `CLI_COMMANDS` as `startInvention`, `recordInventionKnowledge`, `decideInventionNode`, `submitInventionBuild`, `inspectInvention`.

Exports `registerInventionCommands(cli: CliInstance, logger: Logger): void`.

- The four changing commands take one positional `request`: inline JSON, a JSON file path, or `-` for standard input, holding the same object as the MCP tool. Parse it with `parseCliJsonInput(args.request, operation, signal)` inside `withCommandCancellation`, pass the value to the service method, and return `result.value` or `projectAnalysisError(result.error)`.
- `inspect-invention` takes a positional `workspace` (made absolute with `absoluteCallerPath`) and options `view`, `nodeId`, `verifyFiles`.
- Create the service lazily, once, with `createInventionService()`.

Test plan, `tests/boundary/cli/inventionCommandsCli.test.ts`. It runs in process, with no subprocess and no root wiring: create a fresh incur CLI (`Cli.create("rea-invention-test", { version: "0", sync: false })` from `incur`), call `registerInventionCommands(cli, silentLogger)`, and drive it with `cli.serve([...args, "--json"], { stdout, exit })` in a `createTestTempDirectory` workspace. Cover `start-invention` with inline JSON, then `inspect-invention` with `--view tree`; `record-invention-knowledge` with a JSON file path; and a rule violation reported as a projected error with a non-zero exit. `src/cli` has no source test project, so this test lives in `cli-boundary` and runs with `npm run test:focused`. The root's `tests/boundary/cli/inventionCli.test.ts` covers the built executable.

## 1.2.2.2 Agent guidance

The method as an agent reads it. Depends on Workflow contracts. While planning the replay, the two documents measured 93 and 108 non-blank lines, 201 together, so IA would refuse this as one leaf. It was split into Skill reference and User guide, each within the limit. `tests/conformance/inventionGuidance.test.ts` is the glue's test. The one-line edits to `SKILL.md`, `docs/README.md` and `docs/.vitepress/documentation.ts` change existing files that IA cannot attribute to a node (see Lessons).

- `.agents/skills/reverse-engineer-anything/references/invent-anything.md`, linked from that skill's `SKILL.md`: when to use IA, the method, how to choose between split and the three leaf kinds, how to size a leaf honestly (the heuristic in Lessons), how to write a leaf contract a separate builder can build, and how to hand the build frontier to parallel builders.
- `docs/guides/invention/invent-anything.md`: a worked example through the CLI, plus known limitations. First comes the missing regroup operation: four times in IA's own build, a glue held real work and a level had to be inserted, which the ledger cannot express. Then: one ledger per workspace; serialization within one process only; and the test command is not a sandbox.

Test plan, `tests/conformance/inventionGuidance.test.ts`: the skill's `SKILL.md` links the reference, `docs/README.md` links the guide, and every tool name that either document mentions is one of the five.

## Lessons from building

Each wave's surprises go back into the contracts above before the next wave is dispatched.

- **Wave 1.** A session ended while both builders were running. Their files landed but neither reported back, so files on disk are not a build: the planner reruns every leaf's test before checking it off. IA applies the same rule by measuring files and running the test itself (R6, R7).
- **Wave 1.** Unprompted, the Tree shape builder used `Object.hasOwn` so that inherited properties can't pass as node ids. That gap was in the plan, so it now appears in Conventions, in the Ledger schema's `nodes` key schema, and in Model's `findNode`. The Ledger schema got a one-line change to match.
- **Wave 1 integration.** I expected a test to show `__proto__` keys being refused, but Zod 4 drops them from records instead. That is safe, though not what I predicted. Edge behavior is now probed before a test asserts it (Conventions).

- **Wave 2.** Model came in at 115 lines and Requests at 116, and both builders said the lint caps forced more structure than the line limit did. The Requests builder reached for one-letter names to fit. I restored real names and added the two conventions above. Planning lesson: a contract that lists more than about eight independent checks or ten described fields is a split waiting to happen, so its estimate should be at most 90 lines.
- **Wave 2.** Two checks belong to later nodes, not to the schemas, and are now named in their contracts. `inspect` with `view: "node"` needs a `node_id` (Service core enforces this). Submitted paths must stay inside the workspace (Build files enforces this through `realpath`).

- **Wave 3.** I estimated Decision at under 120 lines. Clear code took 176: nine refusals, each with a corrective message, come to about five formatted lines apiece. The builder stopped and reported instead of compressing, and the node was reopened and split along the seam it suggested, which is IA's own method applied to IA. Sizing heuristic for leaf contracts and for IA's guidance: count about 5 lines per refusal that carries a message, about 3 per described schema field, about 3 per imported module, and split anything above 90 or anything with more than four refusals. The Agent guidance node passes this heuristic on.
- **Wave 4.** Build rules overflowed as well (168 lines) despite the wave-3 heuristic. Imports took 22 lines for six modules, because a type list too long for one line puts each name on its own line, so imports cost about 3 lines per module. A rules node with more than four refusals or more than three exported functions should be planned as a split from the start. Two of the three rules leaves overflowed, so the miss is systematic, not noise.
- **Wave 4.** A reopened leaf's glue re-exports the leaf's original names, so nodes that depend on it need no change. IA's ledger behaves the same way: a `depends_on` entry naming a node stays valid after that node is reopened and split, and only a dependency on something below the reopened node blocks a reopen.
- **Wave 4.** Rules' glue (`nextInventionAction`) imports only Status, so it was written while Build rules, in its other child, was still being split. It counts as complete only after both children are complete and its tests run again. IA enforces the same order through `upstream_incomplete`. Writing a node early is a scheduling choice; verifying in order is the invariant.
- **Wave 5.** The sizing rule was applied before building this time. Projection and Build verification, both estimated above 90, were split before anyone built them.
- **Wave 5, an IA design gap.** The glue of Workflow contracts turned out to hold substantial work: descriptions and examples, about 130 lines. Under IA's rules the only fix is to reopen the node, which discards its finished children (Requests and Results). Here a level was inserted instead (Schemas over the finished leaves, Tool texts over two new leaves), and the ids of the finished leaves changed. IA has no such operation yet: a split node can only be reopened as a whole. Until IA gains a regroup operation that keeps built descendants, the planner keeps glue to pure assembly and puts any text or logic into leaves. This is recorded as a known limitation in the guide.
- **Wave 5.** One builder skipped the red step. I broke the code on purpose three times and its tests caught every break, which stands in for the missed red step. The planner uses this check whenever a builder reports skipping red.
- **Session break.** Five builders finished after the session ended. Their files were found on disk with no reports, and all five passed re-verification, which is the wave-1 rule working as intended. Before relying on `as const satisfies Pick<ToolContract, ...>` for examples that contain arrays, I checked it with the compiler: `satisfies` checks the literal before `as const` makes it readonly, so it type-checks.
- **Crash recovery.** After the laptop crashed, three of five builders' files were on disk and passed re-verification. The two missing nodes were dispatched again with their original briefs, which now tell a retrying builder to treat any leftover file as an unverified draft.
- **Tool texts.** A builder wrote "'impossible' alone is refused" into decide's description because my spec said it. IA cannot judge that; it only requires a named constraint. A builder faithfully turns a spec's overclaim into a tool's overclaim, so the spec now says only what IA enforces. A second text applied the 120-line limit to leaves only, while `checkBuildFiles` applies it to every node. Agent-facing text is checked line by line against the code, not only by its tests.
- **Wave 6.** Service core's glue was estimated at about 140 lines, so for the third time a glue held real work. Inserting a level would have renumbered about 25 finished nodes. Instead, the two split nodes below it that had no glue each received glue that genuinely joins their children: Inspection joins Projection with change detection, and Service support joins the request contracts with the workflow ports. IA allows this, because a split node's build may contain code without its decision changing. Planning rule, which the guide should carry: put shared plumbing in the lowest split node whose children it joins. A split node planned with no glue is spare capacity, not empty space.
- **Wave 6.** Re-reading the Service core contract turned up a race in the exact case IA exists for. A parent's test runs outside the serialized section, so a child rebuilt in the meantime would let the parent record a child build that its test never saw. The contract now re-checks upstream passing build ids inside the section. This edge case is not speculative: parallel builders on one workspace are IA's intended use.
- **Surfaces planning.** Two hidden dependencies on registry wiring were found by reading code before dispatching. `PromptContract` types its tool names from `TOOL_CONTRACTS`, so the guided workflow moved into root wiring. MCP registration avoids `toolContract(name)` and iterates the contract array directly. The CLI leaf was given an in-process test in `cli-boundary`, because `src/cli` has no source test project. Checking where a leaf's test can live is part of writing its contract.
- **Wave 7.** Service core came in at 231 lines against an estimate of 90, the worst miss so far. Thirteen imported modules and five wrapped methods put its floor near 180. This was the fourth glue that held real work, and no empty glue slot was nearby, so a level was inserted (Foundations over the two finished subtrees, Service workflows over two new leaves), shifting 30 finished ids by one segment. In every one of the four cases the honest fix was a regroup that IA's ledger cannot express, because node ids encode position. A regroup operation that keeps built descendants is therefore the most needed next feature, and the guide says so.
- **Wave 7.** The builder reported that a three-node test needed the root decided `buildable` because "a split root's glue only builds once it has a buildable decision". That was false. The test's second `decide` on the root was refused with `already_decided`, and its result was never checked. A claim in a builder's report is checked against the code like the code itself, and a test must never ignore a call's result.
- **Wave 7.** Engine's test was planned for `tests/composition`, whose lint rule forbids invoking processes. Its end-to-end test launches the real test command, so it moved to `tests/boundary/invention`. This is the second time a test location had to be checked against the repo's project rules. That check is now part of writing every contract.
- **Wave 8, requirement gap.** The Engine builder noticed that a refusal's text did not name its rule. R10 requires it, and the rule survived only as prose. `violationError` now puts `observed: { rule, node_id }` on the `node_id` issue, and the repo's error projection already delivers `observed` to clients. Nothing in the tree had a test for R10 end to end, so the MCP registration test now asserts it. Lesson: trace each requirement to a test before building the surfaces.
- **Wave 8, guidance.** The guidance builder linked from the skill to the guide by a relative path, but the skill ships in the package and `docs/` does not. Skill files link docs by GitHub URL, as the other references do. Review also fixed one verification step written from outside IA and a glue example that contradicted its own glue text.
- **Replay planning, brownfield edits.** IA measures whole files, so a node owns each file it submits. The root's work, and the guidance index entries, are edits of a few lines to existing files of up to 965 lines, which no node can own. In the replay these nodes own no files and are verified by their tests alone. That is honest, but unmeasured. For brownfield work, such as rebuilding into an existing codebase, IA should measure a node's diff rather than whole files. This goes on the known-limitations list.
- **Replay planning, IA caught a mis-sized leaf.** Agent guidance holds two documents totalling 201 lines, so IA would refuse it as one leaf. It was split into Skill reference and User guide, which is IA's own rule correcting its plan.
- **Replay planning, an IA correctness gap.** To declare honest dependencies for the replay, every node's imports were listed. Most glue nodes import nodes outside their own subtree: Inspection imports Status and Model, Projection imports Rules, and Build verification imports Build rules. Only `buildable` leaves can declare `depends_on`, so a glue's upstream set was its two children alone. Changing Model would therefore not invalidate a glue that imports it, which silently breaks R8. Fix: a `split` decision accepts `depends_on` too, and everything that computes or validates upstream nodes includes it. That covers the ledger schema, the decide request, the split rule's dependency check, `upstreamIdsOf`, Model's structural check, and reopen's `dependents_exist` check. See node "Glue dependencies".
- **Wave 9.** The MCP builder cast the service result to `JsonValue`, because Zod's `.optional()` infers `key?: T | undefined`, which `exactOptionalPropertyTypes` will not assign to a JSON object. I checked with the compiler that `.exactOptional()` infers `key?: T`, still accepts a missing key, refuses an explicit `undefined`, and emits the same JSON Schema. The Results schema now uses it and the cast is gone. This fixes the type where it is produced instead of patching it where it is used.
- **Glue dependencies.** Adding a required field to a stored union would have broken every fixture that hand-builds the old shape, in about ten test files. A field added to stored data stays optional, and the readers supply the default.
- **Acceptance replay, first run.** Before any building, the replay's order check refused the tree. The glue-dependency change had put `dependencyViolation` in Leaf rules, and Split rule, its earlier sibling, imported it, so a node depended on a sibling built after it. IA itself refuses such a declaration with `invalid_dependency`. All 316 unit tests passed, because none of them checks the build order of the whole tree against real imports. The function moved into Split rule, and Leaf rules now imports it from there. Lesson: shared helpers live in the earliest node that uses them, and replaying the plan through IA is a check the unit suites cannot replace.
- **Wave 3.** `AnalysisInputError.message` is a fixed string, so the readable reason lives in `userMessage`. Tests and consumers read `userMessage`.

## Glue dependencies (improvement after root wiring)

Found while planning the replay (see Lessons). A split decision gains `depends_on`. It changes these finished nodes, each of which is then built again, as IA requires when a node changes:

- **Ledger schema:** the `split` variant gets an optional `depends_on: z.array(inventionNodeIdSchema).max(16).exactOptional()`, and every reader treats a missing field as `[]`. It is optional, not defaulted, so existing ledgers stay readable and the many fixtures that hand-build `{ kind: "split", glue }` stay valid. The split rule stores it only when it is non-empty.
- **Requests:** the decide request's `split` variant accepts `depends_on`, sharing one described field with `buildable`.
- **Leaf rules:** the dependency check moves into an exported `dependencyViolation(ledger, nodeId, dependsOn)`, used by `buildableNode`. `reopenNode`'s `dependents_exist` also counts `depends_on` held by remaining `split` nodes.
- **Split rule:** checks `depends_on` with `dependencyViolation` before adding the children. A split node's dependency may not be in its own subtree: the children do not exist yet, and a dependency must come before the node in post-order.
- **Status:** `upstreamIdsOf` returns the two child ids followed by `depends_on` for a split node.
- **Model:** the `depends_on` structural check applies to `split` decisions as well.
- **Decomposition tool texts:** decide's description says that a split may name the nodes its glue imports.

Test plan: a split with a dependency on an earlier node is accepted and one on a later node is refused; a split parent becomes `waiting` until its dependency completes; changing the dependency's build returns the split parent to `ready_to_build`; reopening the dependency's ancestor is refused while a split node depends on a node below it; a ledger without the field still loads.

## 1 Root — registry wiring

Existing files only: the `invention` tool family (`toolFamilyIds.ts`, `toolFamilies.ts`, `toolContracts.ts`, `toolEffects.ts`), CLI names (`cliCommandNames.ts`), the two family registrars (`cli.ts`, `createServer.ts`), the provider-root boundary and adapter test project lists, and the documentation index. Already done: effect audits, CLI names, the boundary root and the adapter test project.

Facts checked in the existing suite:

- `src/contracts/toolEffects.test.ts` pins the sorted list of destructive tools, so `submit_invention_build` is added to it.
- All five tools stay out of `TARGET_CONTENT_FREE_TOOLS`: `output_tail` is output from a process the caller chose, and knowledge is free text. MCP delivery therefore marks every IA result as untrusted data.
- `tests/boundary/cli/cliToolCoverage.test.ts` matches tool names to CLI commands by replacing `_` with `-`, and every IA tool has a command of that exact name, so no alias entry is needed.
- `src/contracts/toolFamilies.test.ts` needs one definition per published id, registrars in id order, and every contract in exactly one family.

Root wiring also adds the guided workflow `invent_anything` to `src/contracts/promptContracts.ts`. It takes the required arguments `name` and `workspace` and the optional `artifact_path`, and its steps name the five tools in method order. This moved from Agent guidance because `PromptContract` types its tool names from `TOOL_CONTRACTS`, so the entry cannot type-check until the invention tools are in the catalog.

Test plan: `tests/boundary/mcp/inventionMcp.test.ts` drives a whole invention through the built MCP server; `tests/boundary/cli/inventionCli.test.ts` does the same through the built CLI and confirms both surfaces read the same ledger.
