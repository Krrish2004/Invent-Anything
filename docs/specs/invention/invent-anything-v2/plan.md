# Plan

v2 is built with IA's method, like v1. The tree below is the whole of IA after v2. **NEW** marks a node that v2 adds. **CHANGED** marks a v1 node whose files v2 edits. Every other node is unchanged. Builders read **Conventions** and their own node's section. The [v1 plan](../invent-anything/plan.md) still describes the unchanged nodes, and its Conventions apply here too.

## Tree

```
1                    IA: Invent Anything        split  glue: registry wiring in existing files   CHANGED
1.1                  Engine                     split  glue: src/composition/invention.ts        CHANGED
1.1.1                Service core               split  glue: src/application/invention/InventionService.ts   CHANGED
1.1.1.1              Foundations                split  no glue; both children's tests together
1.1.1.1.1            Core                       split  no glue; both children's tests together   NEW level
1.1.1.1.1.1          Method                     split  glue: src/domain/invention/inventionMethod.ts
1.1.1.1.1.1.1        Model                      split  glue: src/domain/invention/inventionModel.ts   CHANGED
1.1.1.1.1.1.1.1      Schema and shape           split  no glue; both children's tests together   NEW level
1.1.1.1.1.1.1.1.1    Ledger schema              leaf   src/domain/invention/inventionLedger.ts   CHANGED
1.1.1.1.1.1.1.1.2    Tree shape                 leaf   src/domain/invention/inventionTreeShape.ts
1.1.1.1.1.1.1.2      Rule vocabulary            leaf   src/domain/invention/inventionViolation.ts   NEW
1.1.1.1.1.1.2        Rules                      split  glue: src/domain/invention/inventionNextAction.ts   CHANGED
1.1.1.1.1.1.2.1      Top-down rules             split  no glue; both children's tests together
1.1.1.1.1.1.2.1.1    Understanding              leaf   src/domain/invention/inventionUnderstanding.ts
1.1.1.1.1.1.2.1.2    Decision                   split  glue: src/domain/invention/inventionDecision.ts   CHANGED
1.1.1.1.1.1.2.1.2.1  Structure rules            split  no glue; both children's tests together   NEW level
1.1.1.1.1.1.2.1.2.1.1  Split rule               leaf   src/domain/invention/inventionSplitRule.ts
1.1.1.1.1.1.2.1.2.1.2  Regroup                  split  no glue; both children's tests together   NEW
1.1.1.1.1.1.2.1.2.1.2.1  Renumber               leaf   src/domain/invention/inventionRenumber.ts   NEW
1.1.1.1.1.1.2.1.2.1.2.2  Regroup rule           leaf   src/domain/invention/inventionRegroup.ts   NEW
1.1.1.1.1.1.2.1.2.2  Leaf rules                 leaf   src/domain/invention/inventionLeafRules.ts
1.1.1.1.1.1.2.2      Bottom-up rules            split  no glue; both children's tests together
1.1.1.1.1.1.2.2.1    Status                     leaf   src/domain/invention/inventionStatus.ts
1.1.1.1.1.1.2.2.2    Build rules                split  glue: src/domain/invention/inventionBuild.ts   CHANGED
1.1.1.1.1.1.2.2.2.1  Admission and files        split  no glue; both children's tests together   NEW level
1.1.1.1.1.1.2.2.2.1.1  Build admission          leaf   src/domain/invention/inventionBuildAdmission.ts
1.1.1.1.1.1.2.2.2.1.2  Build file rules         leaf   src/domain/invention/inventionBuildFileRules.ts
1.1.1.1.1.1.2.2.2.2  Import audit               leaf   src/domain/invention/inventionImportAudit.ts   NEW
1.1.1.1.1.2          Workflow parts             split  glue: src/application/invention/InventionServiceSupport.ts   CHANGED
1.1.1.1.1.2.1        Workflow contracts         split  glue: src/contracts/invention/inventionToolContracts.ts   CHANGED
1.1.1.1.1.2.1.1      Schemas                    split  no glue; both children's tests together
1.1.1.1.1.2.1.1.1    Requests                   split  glue: src/domain/invention/inventionRequests.ts   CHANGED (reopened leaf)
1.1.1.1.1.2.1.1.1.1  Request parts              split  no glue; both children's tests together   NEW
1.1.1.1.1.2.1.1.1.1.1  Request fields           leaf   src/domain/invention/inventionRequestFields.ts   NEW
1.1.1.1.1.2.1.1.1.1.2  Decide request           leaf   src/domain/invention/inventionDecideRequest.ts   NEW
1.1.1.1.1.2.1.1.1.2  Other requests             split  no glue; both children's tests together   NEW
1.1.1.1.1.2.1.1.1.2.1  Build requests           leaf   src/domain/invention/inventionBuildRequests.ts   NEW
1.1.1.1.1.2.1.1.1.2.2  Start requests           leaf   src/domain/invention/inventionStartRequests.ts   NEW
1.1.1.1.1.2.1.1.2    Records                    split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.1.1.2.1  Results                    leaf   src/domain/invention/inventionResults.ts   CHANGED
1.1.1.1.1.2.1.1.2.2  Events                     leaf   src/domain/invention/inventionEvents.ts   NEW
1.1.1.1.1.2.1.2      Tool texts                 split  no glue; both children's tests together
1.1.1.1.1.2.1.2.1    Core tool texts            split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.1.2.1.1  Decomposition tool texts   leaf   src/contracts/invention/inventionDecompositionToolTexts.ts   CHANGED
1.1.1.1.1.2.1.2.1.2  Build tool texts           leaf   src/contracts/invention/inventionBuildToolTexts.ts   CHANGED
1.1.1.1.1.2.1.2.2    Proposal tool text         leaf   src/contracts/invention/inventionProposalToolText.ts   NEW (split out at 122 lines)
1.1.1.1.1.2.2        Workflow steps             split  glue: src/application/invention/InventionInspection.ts   CHANGED
1.1.1.1.1.2.2.1      Steps core                 split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.2.1.1    Projection                 split  glue: src/domain/invention/inventionProjection.ts   CHANGED
1.1.1.1.1.2.2.1.1.1  Insights                   split  no glue; both children's tests together   NEW
1.1.1.1.1.2.2.1.1.1.1  Root verdict             leaf   src/domain/invention/inventionVerdict.ts   NEW
1.1.1.1.1.2.2.1.1.1.2  Size advice              leaf   src/domain/invention/inventionSizeAdvice.ts   NEW
1.1.1.1.1.2.2.1.1.2  Listing                    split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.2.1.1.2.1  Progress                 leaf   src/domain/invention/inventionProgress.ts   CHANGED
1.1.1.1.1.2.2.1.1.2.2  Rows                     leaf   src/domain/invention/inventionRows.ts
1.1.1.1.1.2.2.1.2    Build verification         split  glue: src/application/invention/InventionBuildWorkflow.ts   CHANGED
1.1.1.1.1.2.2.1.2.1  Change detection           leaf   src/application/invention/InventionBuildChanges.ts   CHANGED
1.1.1.1.1.2.2.1.2.2  Outcome                    split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.2.1.2.2.1  Build checks             leaf   src/application/invention/InventionBuildChecks.ts   NEW
1.1.1.1.1.2.2.1.2.2.2  Verdict                  leaf   src/application/invention/InventionBuildVerdict.ts
1.1.1.1.1.2.2.2      Views                      split  no glue; both children's tests together   NEW
1.1.1.1.1.2.2.2.1    Diagram                    leaf   src/domain/invention/inventionDiagram.ts   NEW
1.1.1.1.1.2.2.2.2    Brief                      split  glue: src/domain/invention/inventionBrief.ts   NEW
1.1.1.1.1.2.2.2.2.1  Brief sections             leaf   src/domain/invention/inventionBriefSections.ts   NEW
1.1.1.1.1.2.2.2.2.2  Brief rules                leaf   src/domain/invention/inventionBriefRules.ts   NEW
1.1.1.1.2            Proposal domain            split  no glue; both children's tests together   NEW
1.1.1.1.2.1          Proposal shape             split  glue: src/domain/invention/inventionProposal.ts   NEW
1.1.1.1.2.1.1        Directory trie             leaf   src/domain/invention/inventionSourceTrie.ts   NEW
1.1.1.1.2.1.2        Binary layout              leaf   src/domain/invention/inventionProposalLayout.ts   NEW
1.1.1.1.2.2          Proposal apply             leaf   src/domain/invention/inventionProposalApply.ts   NEW
1.1.1.2              Service workflows          split  no glue; both children's tests together
1.1.1.2.1            Commit layer               split  no glue; both children's tests together   NEW level
1.1.1.2.1.1          Commit core                split  no glue; both children's tests together   NEW level (Ledger commits reached 171 lines)
1.1.1.2.1.1.1        Event entries              leaf   src/application/invention/InventionEventEntries.ts   NEW
1.1.1.2.1.1.2        Ledger commits             leaf   src/application/invention/InventionLedgerCommits.ts   CHANGED
1.1.1.2.1.2          Start commit               leaf   src/application/invention/InventionStartCommit.ts   NEW
1.1.1.2.2            Action layer               split  no glue; both children's tests together   NEW level
1.1.1.2.2.1          Build actions              split  no glue; both children's tests together   NEW level (Build submission reached 136 lines)
1.1.1.2.2.1.1        Build submission           leaf   src/application/invention/InventionBuildSubmission.ts   CHANGED
1.1.1.2.2.1.2        Inspect workflow           leaf   src/application/invention/InventionInspectWorkflow.ts   NEW
1.1.1.2.2.2          Intake                     split  no glue; both children's tests together   NEW
1.1.1.2.2.2.1        Evidence check             leaf   src/application/invention/InventionEvidenceCheck.ts   NEW
1.1.1.2.2.2.2        Proposal workflow          leaf   src/application/invention/InventionProposalWorkflow.ts   NEW
1.1.2                Local adapters             split  no glue; both children's tests together
1.1.2.1              Store adapters             split  no glue; both children's tests together   NEW level
1.1.2.1.1            Ledger file                leaf   src/invention/InventionLedgerFile.ts
1.1.2.1.2            Store extras               split  no glue; both children's tests together   NEW
1.1.2.1.2.1          Ledger lock                leaf   src/invention/InventionLedgerLock.ts   NEW
1.1.2.1.2.2          Event log                  leaf   src/invention/InventionEventLog.ts   NEW
1.1.2.2              Probe adapters             split  no glue; both children's tests together   NEW level
1.1.2.2.1            Build probe                split  no glue; both children's tests together
1.1.2.2.1.1          Build files                leaf   src/invention/InventionBuildFiles.ts
1.1.2.2.1.2          Test command               leaf   src/invention/InventionTestCommand.ts
1.1.2.2.2            Probe extras               split  no glue; both children's tests together   NEW
1.1.2.2.2.1          Code scans                 split  no glue; both children's tests together   NEW
1.1.2.2.2.1.1        Import scan                leaf   src/invention/InventionImportScan.ts   NEW
1.1.2.2.2.1.2        Source scan                leaf   src/invention/InventionSourceScan.ts   NEW
1.1.2.2.2.2          Checkers                   split  no glue; both children's tests together   NEW
1.1.2.2.2.2.1        Red check                  leaf   src/invention/InventionRedCheck.ts   NEW
1.1.2.2.2.2.2        Git diff                   leaf   src/invention/InventionGitDiff.ts   NEW
1.2                  Surfaces                   split  no glue; both children's tests together
1.2.1                MCP registration           leaf   src/server/registerInventionTools.ts   CHANGED
1.2.2                CLI and guidance           split  no glue; both children's tests together
1.2.2.1              CLI commands               leaf   src/cli/inventionCommands.ts   CHANGED
1.2.2.2              Agent guidance             split  no glue files; the conformance test joins its children
1.2.2.2.1            Skill docs                 split  no glue; both children's tests together   NEW level
1.2.2.2.1.1          Skill reference            leaf   .agents/skills/reverse-engineer-anything/references/invent-anything.md   CHANGED
1.2.2.2.1.2          Build loop                 leaf   .agents/skills/reverse-engineer-anything/references/invent-anything-build-loop.md   NEW
1.2.2.2.2            User guide                 leaf   docs/guides/invention/invent-anything.md   CHANGED
```

The order follows real imports, and each node sits after everything it imports. Rule vocabulary comes before Model, which re-exports it. Events comes after Requests, whose decide schema it reuses. The Proposal domain comes after Results, which defines the proposed-node shape. Diagram and Brief come before Inspection, which serves them. The store adapters do not import the Red check; Engine wires red-check recovery into the store's `read`.

## Conventions

The [v1 Conventions](../invent-anything/plan.md#conventions) apply in full. In particular: ESM with `.js` imports; `Result`/`ok`/`err` from `src/domain/result.ts`; no mutation; one JSDoc line per export; at most 120 non-blank lines per node's files; colocated Vitest tests written first; `Object.hasOwn` for record lookups; `createTestTempDirectory`; and the commands under the Node 24.22.1 PATH. These additions are lessons learned in v1:

- **Memory budget.** Never run `npx tsc`. On this 24-core machine it starts TypeScript 7 unbounded, and one process grew to 7–9 GB. Concurrent builders exhausted 30 GB of RAM, and the OOM killer took down the user's terminal and desktop session four times. Typecheck only with `npm run typecheck`, which runs the repo's bounded checker (2 checkers, 3 GB cap; measured peak 1.45 GB, 8 s), once at the end. At most 3 builders run at once.
- **Additive and optional.** A new stored field is `.exactOptional()`, and its readers treat absence as the old behavior. A new port method is optional (`method?(...)`). Never make an existing fixture invalid.
- **Shared helpers live in the earliest node that uses them.** Never import from a node that comes later in the tree.
- **When a CHANGED node grows past 120 lines, stop and report.** Do not compress it.
- **Never ignore a returned `Result` in a test.**
- **Run the whole invention suite before reporting:**

  ```sh
  npm run test:local -- $(ls src/domain/invention/*.test.ts src/contracts/invention/*.test.ts src/application/invention/*.test.ts src/invention/*.test.ts src/server/registerInventionTools.test.ts tests/conformance/inventionGuidance.test.ts)
  ```

  Also run `npm run typecheck` (the whole project must be clean) and `node scripts/verify-module-boundaries.mjs <your files>`.

- **New rule names**, all in Rule vocabulary: `undeclared_dependency`, `tests_not_red`, `stale_revision`, `not_regroupable`, `proposal_needs_fresh_invention`.

## Shared shapes (v2 additions)

```ts
// Ledger schema additions, all exactOptional:
//   source:            evidence_id?: string  (/^ev_[a-f0-9]{64}$/u)
//   buildable decision: prior_art?: string   (inventionText(2000))
//   build file:         measure?: "whole" | "diff"
//   ledger:             base_commit?: string (/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u)
// Results additions (Results owns every output shape):
//   progress.estimate_ratio: number | null
//   verdict?: { kind: "open" | "buildable_now" | "bounded" | "complete"; constraints: string[]; remaining_estimated_loc: number }
//   advice?: string[]; brief?: string; diagram?: string
//   events?: { revision: number; at: string; operation: string; node_id: string | null }[]
//   proposal?: InventionProposedNode[]
type InventionProposedNode = {
  node_id: string;
  title: string;
  goal: string;
  kind: "split" | "buildable" | "undecided";
  file?: string;
  estimated_loc?: number;
  glue?: string;
};
// Events:
type InventionEventCommand =
  | { kind: "start"; name: string; goal: string; base_commit?: string }
  | InventionCommand; // record_knowledge | decide | record_build
type InventionEvent = {
  revision: number;
  at: string;
  operation: string;
  command: InventionEventCommand;
};
// Store and probe ports gain optional methods (see Workflow parts and Change detection).
```

## Domain foundations

### 1.1.1.1.1.1.1.2 Rule vocabulary — NEW `src/domain/invention/inventionViolation.ts`

Move `InventionRule`, `InventionViolation` and `violation` out of `inventionModel.ts` unchanged, and add the five new rule names. Model imports them and re-exports them with `export { violation } from "./inventionViolation.js"; export type { InventionRule, InventionViolation } from "./inventionViolation.js";`, so every consumer keeps importing from Model. The existing tests keep passing unchanged. Add `inventionViolation.test.ts`: `violation` builds a failed result with each field, and the rule union contains the five new names (assert through a typed array).

### 1.1.1.1.1.1.1 Model — CHANGED

Only the move described above. Model must shrink by at least 25 lines.

### 1.1.1.1.1.1.1.1.1 Ledger schema — CHANGED

Add the four `exactOptional` fields listed in Shared shapes. Tests: each field parses when present, and a ledger without any of them still parses. A malformed `evidence_id` or `base_commit` is refused, and an explicit `undefined` is refused.

### 1.1.1.1.1.1.2.1.2.1.2.1 Renumber — NEW `src/domain/invention/inventionRenumber.ts`

Exports `pushDownChildren(ledger: InventionLedger, nodeId: string): InventionLedger`. It returns a new ledger in which every node at or below `${nodeId}.1` is moved to `${nodeId}.1.1…` and every node at or below `${nodeId}.2` to `${nodeId}.1.2…`. Each moved node's `node_id` is updated, and every `depends_on` entry in the whole ledger, in both `buildable` and `split` decisions, is rewritten with the same mapping. The revision and builds are unchanged, and it does not create `${nodeId}.1` or `${nodeId}.2`, which is the caller's job. Write the mapping as one exported helper, `pushDownId(nodeId, id): string`. Tests: the mapping for the node, its children and deep descendants; nodes outside the subtree are untouched; dependencies are rewritten inside and outside the subtree; the input is not mutated.

### 1.1.1.1.1.1.2.1.2.1.2.2 Regroup rule — NEW `src/domain/invention/inventionRegroup.ts`

Exports `type InventionRegroupInput = { readonly kind: "regroup"; readonly title: string; readonly goal: string; readonly glue: string; readonly knowledge: InventionKnowledge; readonly second: { readonly title: string; readonly goal: string } }`, and `regroupNode(ledger, node, input): Result<InventionLedger, InventionViolation>`.

Rules, in order:

1. `not_regroupable` unless the node's decision is `split`.
2. `trivial_split` when `input.title` and `input.second.title` match each other or the node's title, using the same normalization as Split rule.
3. `depth_limit` when the deepest node of the subtree, one level deeper, would exceed `INVENTION_MAX_DEPTH`.
4. `node_limit` when two more nodes would exceed `INVENTION_MAX_NODES`.

Otherwise apply `pushDownChildren`, then create `${id}.1` as a split node: `{ title, goal, knowledge, decision: { kind: "split", glue }, build: null }`. Create `${id}.2` as `{ title: second.title, goal: second.goal, knowledge: null, decision: null, build: null }`. Clear the node's own build, keep its decision, and revise once.

Tests: each rule; a regroup over built children keeps their builds and `complete` statuses (use `inventionStatuses`); the new first child becomes `ready_to_build` and the second needs knowledge; an outside dependency into the moved subtree still resolves; `inventionLedgerProblems` is empty afterwards.

### 1.1.1.1.1.1.2.1.2 Decision — CHANGED

`InventionDecisionInput` gains `InventionRegroupInput`. `decideNode` dispatches `regroup` straight after `reopen`, before the knowledge and already-decided checks, because regroup acts on a decided split node. Test: regroup through `decideNode`, with one success and one `not_regroupable` refusal.

### 1.1.1.1.1.1.2.2.2.2 Import audit — NEW `src/domain/invention/inventionImportAudit.ts`

Exports `undeclaredImports(ledger, nodeId, importsByFile: ReadonlyMap<string, readonly string[]>): Result<null, InventionViolation>`. The owners are the `path`s in every other node's recorded `build.files`. The allowed set is `upstreamClosure(ledger, nodeId)` from Build admission. The first import whose owner exists, is not `nodeId` and is not in the allowed set is refused with `undeclared_dependency`: `File <file> imports <import>, owned by node <owner>, which is not upstream of <nodeId>. Add <owner> to depends_on (it must be built earlier) or remove the import.` Imports of unowned files are allowed. Tests: an allowed import of a child, a dependency or an unowned file; a refused sibling import; the message names all four values.

### 1.1.1.1.1.1.2.2.2 Build rules — CHANGED

The glue also re-exports `undeclaredImports`.

### 1.1.1.1.1.1.2 Rules — CHANGED (text only)

The `build` guidance becomes: "Get this node's contract with inspect_invention view brief, build it test-first, then call submit_invention_build with require_red: true. A buildable leaf is one unit within 120 non-blank lines. A split node is the glue that joins its two children, with a test over them together." The `decide` guidance adds one sentence: "To make room under a split node without losing its built children, use kind regroup." The existing test assertions on guidance change with it.

## Schemas

### 1.1.1.1.1.2.1.1.1 Requests — CHANGED (reopened into a split; glue = re-exports only)

Today's `inventionRequests.ts` (120 lines) becomes four leaves plus a glue that only re-exports, so every consumer keeps importing from `inventionRequests.ts`.

- **Request fields** (`inventionRequestFields.ts`): the shared described fields `workspace`, `nodeId`, `sources` (from the ledger, so it now includes `evidence_id`), `relativePaths(what)`, `child`, `dependsOn` (`.default([])`) and `expectedRevision` (`z.int().min(1).exactOptional()`, described as "Refuse the call unless the ledger is at this revision; use it when several builders share a workspace.").
- **Decide request** (`inventionDecideRequest.ts`): `decideInventionNodeInputSchema`. It has today's five kinds, with `prior_art` (optional, `inventionText(2000)`) added to `buildable`, plus `regroup` (`title`, `goal`, `glue`, `what_it_is`, `what_it_does`, optional `how_it_works`, `sources`, `second: child`). It also takes `expected_revision`.
- **Build requests** (`inventionBuildRequests.ts`): `submitInventionBuildInputSchema`, adding `edited_files` (`relativePaths`), `require_red` (boolean, default false) and `expected_revision`. Also `inspectInventionInputSchema`, whose `view` enum gains `brief`, `diagram` and `history`, plus `limit` (integer 1 to 500, default 50, used by history). It exports the types `SubmitInventionBuildInput` and `InspectInventionInput`.
- **Start requests** (`inventionStartRequests.ts`): `startInventionInputSchema` (unchanged); `recordInventionKnowledgeInputSchema` with `how_it_works` (optional, `inventionText(4000)`, described as "How it works or will be built: the third question of the method."), `evidence_bundle` (an optional absolute path, described as "Exported REA evidence bundle that contains every cited evidence_id") and `expected_revision`; and the new `proposeInventionTreeInputSchema` (`workspace`, `source_dir`: an absolute directory, `apply`: boolean, default false).

The decide `regroup` request carries `what_it_is`, `what_it_does` and `sources` flat. The service turns them into `knowledge`. Tests are split across the four leaves. They keep every v1 request test and cover each new field, and `z.toJSONSchema` succeeds for every exported schema.

### 1.1.1.1.1.2.1.1.2.1 Results — CHANGED

Add the Results fields from Shared shapes, and `inventionProposedNodeSchema` with its type `InventionProposedNode`. `verdict` and the other new top-level members are `exactOptional`. `progress.estimate_ratio` is `z.number().min(0).nullable()`. Tests: a full result with every new member parses; v1-shaped results without them parse after adding `estimate_ratio: null` to their progress; `z.toJSONSchema` succeeds.

### 1.1.1.1.1.2.1.1.2.2 Events — NEW `src/domain/invention/inventionEvents.ts`

Exports:

- `inventionEventSchema`, a strict object with `revision` (an integer, at least 1), `at` (an ISO string) and `operation`, plus `command`: a discriminated union of `start` and the three `InventionCommand` kinds. The `decide` decision reuses `decideInventionNodeInputSchema.shape.decision`. The `record_build` outcome is defined from the ledger's build-file schema.
- The type `InventionEvent`.
- `replayInventionEvents(events: readonly InventionEvent[]): Result<InventionLedger, string>`. The first event must be `start`, which runs `startInvention` and then sets `base_commit` if present. Each later command goes through `applyInventionCommand`, but a decide `regroup` decision is first converted to `InventionRegroupInput`, with `knowledge` built from its flat fields. After each step, the ledger's revision must equal `event.revision`. Any refusal or mismatch returns an error string naming the event's revision.

Tests: replaying a recorded sequence reproduces the ledger exactly, including a regroup; a gap in revisions is refused; a first event other than `start` is refused.

## Steps and views

### 1.1.1.1.1.2.2.1.1.1.1 Root verdict — NEW `src/domain/invention/inventionVerdict.ts`

Exports `inventionVerdict(ledger, statuses): NonNullable<InventionResult["verdict"]>`. It is `complete` when the root is complete, `open` while decomposition is open, and `bounded` when any node is blocked; its constraints are `"<id> <title>: <constraint>"` in pre-order. Otherwise it is `buildable_now`. `remaining_estimated_loc` sums `estimated_loc` over buildable nodes that are not complete. Tests: one per kind, plus the remaining sum.

### 1.1.1.1.1.2.2.1.1.1.2 Size advice — NEW `src/domain/invention/inventionSizeAdvice.ts`

Exports:

- `estimateRatio(ledger, statuses): number | null`, equal to `Σ build.loc / Σ estimated_loc` over complete buildable nodes, rounded to two decimals; null when there are fewer than 3 such nodes.
- `sizeAdvice(ledger, statuses, nodeId): string[]`. For a buildable node that is not complete, with a ratio, where `estimated_loc × ratio > 90`, it returns one string: `Estimates here run ×<ratio>; this <est>-line estimate predicts about <round(est×ratio)> lines. Consider reopening and splitting it.` Otherwise it returns `[]`.

Tests: below 3 samples; the ratio; advice present and absent.

### 1.1.1.1.1.2.2.1.1.2.1 Progress — CHANGED

Add `estimate_ratio: estimateRatio(ledger, statuses)`.

### 1.1.1.1.1.2.2.1.1 Projection — CHANGED

Every projection carries `verdict`. When `extras.node` names a node and `sizeAdvice` for it is non-empty, the projection carries `advice`. Never emit an empty `advice`.

### 1.1.1.1.1.2.2.2.1 Diagram — NEW `src/domain/invention/inventionDiagram.ts`

Exports `inventionDiagram(ledger, statuses): string`. It returns a Mermaid `flowchart TD` with one node per ledger node (`n1_2_1["1.2.1 Title"]`; titles have `"` replaced by `'` and are cut to 60 characters), solid edges from parent to child, and dashed edges (`-.->`) from each `depends_on` target to its dependent. It ends with `classDef` lines for the six statuses and one `class` line per status. Tests: the exact text of a three-node tree with one dependency; quote escaping.

### 1.1.1.1.1.2.2.2.2 Brief — NEW (glue `src/domain/invention/inventionBrief.ts`)

- **Brief sections** (`inventionBriefSections.ts`): `briefNodeSection(node)`, which gives the title, id, goal and knowledge (what it is, what it does, how it works when recorded) with sources; `briefDecisionSection(node)`, which gives the decision fields including `prior_art` and `depends_on`; and `briefUpstreamSection(ledger, statuses, node)`, which lists each upstream node's id, title, status and recorded file paths. Each returns Markdown.
- **Brief rules** (`inventionBriefRules.ts`): `briefRules(input: { readonly workspace: string; readonly nodeId: string; readonly kind: "split" | "buildable"; readonly ownedElsewhere: readonly string[] })`. It returns Markdown for the size rule, the test-first rule, the list of files not to touch (at most 50, then a count), and the exact `submit_invention_build` JSON with `require_red: true`.
- **Glue**: `inventionBrief(ledger, statuses, nodeId, workspace): Result<string, InventionViolation>` returns `unknown_node`, or the sections joined with the parent's glue (when one exists) and the rules. `not_buildable` applies to atomic-fact and blocked nodes.

Tests: each section's key lines; the brief of a leaf with a dependency names the dependency's files and the submit JSON; the refusals.

### 1.1.1.1.1.2.2.1.2.1 Change detection — CHANGED (probe port)

`InventionBuildProbe` gains optional methods:

- `imports?(workspace, paths, operation): Promise<Result<ReadonlyMap<string, readonly string[]>, AnalysisError>>`
- `redCheck?(workspace, files, command, timeoutMs, signal?): Promise<Result<InventionTestRun, AnalysisError>>`
- `measureEdits?(workspace, paths, baseCommit, operation): Promise<Result<readonly InventionBuildFile[], AnalysisError>>`
- `baseCommit?(workspace, operation): Promise<Result<string | null, AnalysisError>>`
- `scanSources?(root, operation): Promise<Result<readonly { path: string; loc: number }[], AnalysisError>>`

`changedBuildNodes` is unchanged.

### 1.1.1.1.1.2.2.1.2.2.1 Build checks — NEW `src/application/invention/InventionBuildChecks.ts`

The three new checks moved out of the glue, which stays pure assembly. Exports:

- `measureEdits(probe, ledger, request)`: `ok([])` when `edited_files` is empty. Otherwise it needs `probe.measureEdits` and `ledger.base_commit`, or it returns an `AnalysisInputError` on `["edited_files"]`.
- `auditImports(probe, ledger, nodeId, implementation)`: `ok(null)` when `probe.imports` is absent. Otherwise it runs `undeclaredImports` over the imports of the implementation files.
- `requireRed(probe, request, implementation, signal?)`: `ok(null)` unless `require_red` is set. With no implementation files, or no `probe.redCheck`, it returns an input error on `["require_red"]`. A red run that passes (exit 0 and not timed out) is a `tests_not_red` violation.

### 1.1.1.1.1.2.2.1.2 Build verification — CHANGED

The steps become:

1. admit;
2. measure `files` and `test_files`; measure `edited_files` with `measureEdits`, which needs both the method and `ledger.base_commit`, otherwise an `AnalysisInputError` on `["edited_files"]`. Append the edited files to the measured files.
3. check the files;
4. if `probe.imports` exists, run `undeclaredImports` over the imports of the implementation files, which are the edited files plus `files`;
5. check that upstream is unchanged;
6. if `require_red`: an empty implementation file list is an `AnalysisInputError` on `["require_red"]`; a missing `probe.redCheck` is an input error; otherwise run `redCheck` with the implementation files, and if the run passes (exit 0, not timed out), refuse with `tests_not_red` (`The tests pass with this node's files replaced by empty stubs, so they do not test them. Make the tests import and exercise the implementation.`);
7. run the test;
8. reach the verdict.

Tests: each new step with an in-memory probe; `runTest` is not called after any refusal.

### 1.1.1.1.1.2.2 Workflow steps — CHANGED (Inspection)

`inspectInventionLedger(probe, ledger, request, events?)`:

- `brief` requires `node_id` and adds `brief` from `inventionBrief(..., request.workspace)`;
- `diagram` adds `diagram`;
- `history` adds `events`: the last `limit` of the given events, mapped to `{ revision, at, operation, node_id }`, where `node_id` comes from the command or is null for start.

### 1.1.1.1.1.2 Workflow parts — CHANGED (Service support)

`InventionLedgerStore` gains optional methods:

- `lock?<T>(workspace, operation, task: () => Promise<Result<T, AnalysisError>>): Promise<Result<T, AnalysisError>>`
- `appendEvent?(workspace, event: InventionEvent, operation): Promise<Result<null, AnalysisError>>`
- `readEvents?(workspace, operation): Promise<Result<readonly InventionEvent[], AnalysisError>>`

New export: `exclusive<T>(store, queue, scope: { workspace, operation }, task)` returns `queue.run(workspace, () => store.lock ? store.lock(workspace, operation, task) : task())`. Tests cover both branches.

## Proposal domain

### 1.1.1.1.2.1.1 Directory trie — NEW `src/domain/invention/inventionSourceTrie.ts`

Exports `type InventionSourceGroup = { readonly name: string; readonly path: string; readonly loc: number; readonly file: boolean; readonly children: readonly InventionSourceGroup[] }` and `groupSourceEntries(entries: readonly { path: string; loc: number }[]): InventionSourceGroup`. It builds a directory tree with the root named `"."` and the children sorted by name, sums `loc` upward, and collapses a directory that has exactly one directory child into one group named `a/b`. Tests: nesting, sums, collapsing, sort order.

### 1.1.1.1.2.1.2 Binary layout — NEW `src/domain/invention/inventionProposalLayout.ts`

Exports `layoutProposal(group: InventionSourceGroup, rootTitle: string): InventionProposedNode[]`, in pre-order with ids starting at `"1"`.

Splitting:

- A group with two or more members becomes a `split` node. Its members are cut into two halves at the point that best balances their `loc`, keeping order, and each half is either its single member or a synthetic group titled `<path> (part 1|2)`.
- A single-member chain descends to that member.

Leaves:

- A file with `loc` ≤ 120 is `buildable`, with `file` and `estimated_loc` set to its loc.
- A larger file is `undecided`.
- A node that would exceed depth 24 or 4095 nodes is `undecided`.

Fields:

- The glue is `"Joins <left title> and <right title>."`.
- The goal of a file is `Rebuild <path> with the behavior observed in the source.`, and of a group `Rebuild <path>.`.
- Titles must be unique among siblings and differ from the parent's. Make a duplicate unique with a ` (2)` suffix.

Tests: balancing, ids, an oversized file, sibling-title uniqueness.

### 1.1.1.1.2.1 Proposal shape — NEW glue `src/domain/invention/inventionProposal.ts`

Exports `proposeInventionTree(entries, rootTitle): InventionProposedNode[]`, which is `layoutProposal(groupSourceEntries(entries), rootTitle)`. Test: one end-to-end call.

### 1.1.1.1.2.2 Proposal apply — NEW `src/domain/invention/inventionProposalApply.ts`

Exports `applyProposal(ledger, proposal, sourceRoot): Result<{ ledger: InventionLedger; commands: InventionCommand[] }, InventionViolation>`.

- `proposal_needs_fresh_invention` unless the root has no knowledge and no decision.
- In pre-order, each node gets `record_knowledge`: `what_it_is` = its title, `what_it_does` = its goal, and the sources are `[{ basis: "observed", reference: "<sourceRoot>/<file or path>" }]`. The proposed root's reference is `sourceRoot`.
- Then a `decide` for every split or buildable node. A split's children come from the next ids. A buildable gets `interface: "Matches the observed module <file>."`, `approach: "Rebuild from the observed source."`, `test_plan: "Tests that pin the observed behavior of <file>."`, its `estimated_loc` and `depends_on: []`. Undecided nodes get no decision.
- Commands are applied with `applyInventionCommand`, and the first refusal is returned.

Tests: a small proposal yields the expected statuses; a non-fresh ledger is refused; the commands replay to the same ledger.

## Service workflows

### 1.1.1.2.1.1 Ledger commits — CHANGED

- `startInWorkspace` and `alreadyStarted` move to Start commit.
- Every read-modify-write goes through `exclusive`.
- `InventionScope` gains `expectedRevision?: number`. After loading, a mismatch is refused with `violationError(operation, { rule: "stale_revision", node_id: "1", message: "The ledger is at revision <r>, not <expected>; inspect it and retry." })`.
- After a successful write, if `store.appendEvent` exists, append `{ revision, at: new Date().toISOString(), operation, command }`. A failed append is returned as the error, after the write. Its message says the ledger was saved and the event was not.
- New export: `commitCommands(context, scope, ledger, commands)`. It writes a ledger produced by several commands, such as an applied proposal, and appends one event per command with revisions `ledger.revision - commands.length + 1 … ledger.revision`.

Tests: stale revision; events appended in order; event revisions under `commitCommands`.

### 1.1.1.2.1.1.1 Event entries — NEW `src/application/invention/InventionEventEntries.ts`

Split out of Ledger commits when it reached 171 lines. It owns `InventionServiceContext`, `InventionScope`, `CommitEntry`, `eventCommand` (the inverse of `decisionInputOf`: a regroup's `knowledge` becomes flat request fields), `checkRevision` (`stale_revision`) and `logEntries`. Ledger commits re-exports the types and `checkRevision`.

### 1.1.1.2.1.2 Start commit — NEW `src/application/invention/InventionStartCommit.ts`

Exports `startInWorkspace(context, request)`, moved from Ledger commits. It now records `base_commit` from `context.probe.baseCommit` when that method exists and returns a commit, runs under `exclusive`, and appends a `start` event. Tests: base commit recorded or absent; the start event; starting twice is refused.

### 1.1.1.2.2.1.1 Build submission — CHANGED

- Use `exclusive` for the reload-and-record section.
- Refuse a stale `expected_revision` against the fresh ledger, in the same way as Ledger commits.
- Pass the new request fields through to `verifyInventionBuild`.

### 1.1.1.2.2.1.2 Inspect workflow — NEW `src/application/invention/InventionInspectWorkflow.ts`

Split out of Build submission when it reached 136 lines. Exports `inspectInWorkspace(context, request)` and `readHistory`.

- `inspectInWorkspace` reads events with `store.readEvents` when `view === "history"` and the method exists. Without the method, history is an input error on `["view"]`.
- Other views load the ledger and delegate to Inspection.

### 1.1.1.2.2.2.1 Evidence check — NEW `src/application/invention/InventionEvidenceCheck.ts`

Exports `checkKnowledgeEvidence(request: { readonly sources: readonly InventionSource[]; readonly evidence_bundle?: string }, readBundle = readImmutableEvidenceBundle, signal?): Promise<Result<null, AnalysisError>>`.

- If no source has an `evidence_id`, return `ok(null)`.
- If some do but `evidence_bundle` is missing, return an `AnalysisInputError` on `["evidence_bundle"]`.
- Read the bundle with `readBundle(path, signal, undefined, "record_invention_knowledge")`; a failure passes through.
- Each cited id must be among `bundle.records[].evidence_id`. Otherwise return an `AnalysisInputError` on `["sources", i, "evidence_id"]`: `Evidence <id> is not in bundle <path>. Export the bundle after the analysis that produced it.`

Tests use an injected `readBundle`.

### 1.1.1.2.2.2.2 Proposal workflow — NEW `src/application/invention/InventionProposalWorkflow.ts`

Exports `proposeInWorkspace(context, request)`.

- If `context.probe.scanSources` is missing, return an input error.
- Scan `source_dir`, load the ledger and compute `proposeInventionTree(entries, ledger.name)`.
- Without `apply`, return `projectInvention(ledger, { proposal })` and write nothing.
- With `apply`, under `exclusive`, reload, run `applyProposal` (mapping a violation with `violationError`) and `commitCommands`, then return the projection with `proposal`.

Tests use an in-memory store and a probe whose `scanSources` returns fixed entries.

### 1.1.1 Service core — CHANGED

- `recordKnowledge` runs `checkKnowledgeEvidence` first. Its scope carries `expected_revision`.
- `decide` converts a `regroup` request to `InventionRegroupInput`, with `knowledge` built from its flat fields, and carries `expected_revision`.
- New method `propose(input)` uses `proposeInventionTreeInputSchema` and delegates to `proposeInWorkspace`.
- `start` delegates to Start commit.

If the class passes 120 lines, stop and report.

## Adapters

### 1.1.2.1.2.1 Ledger lock — NEW `src/invention/InventionLedgerLock.ts`

Exports `withLedgerLock<T>(workspace, operation, task, options?: { timeoutMs?: number; staleMs?: number }): Promise<Result<T, AnalysisError>>`.

- Create `.ia/` if it is missing.
- Acquire `.ia/lock` with `open(path, "wx")`, writing `{ pid, at }`.
- On `EEXIST`, retry every 25 ms until `timeoutMs` (default 30 000). Break the lock when the holder's pid is not alive (`process.kill(pid, 0)` throws `ESRCH`) or the lock is older than `staleMs` (default 600 000).
- Run the task, then always remove the lock in `finally`.
- A timeout is an `AnalysisInputError` naming the lock file and the holder's pid.

Tests: mutual exclusion of two concurrent tasks (record their start and end order); a stale lock left by a dead pid is broken; the timeout refusal; the lock is removed after the task fails.

### 1.1.2.1.2.2 Event log — NEW `src/invention/InventionEventLog.ts`

Exports `appendInventionEvent(workspace, event, operation)` and `readInventionEvents(workspace, operation)`.

- Append one JSON line to `.ia/events.jsonl` with `appendFile`.
- On reading, a missing file gives `[]`. Each line is parsed with `inventionEventSchema`, and a bad line is an `AnalysisInputError` naming its line number.

Tests: append and read back, a missing file, a corrupt line.

### 1.1.2.2.2.1.1 Import scan — NEW `src/invention/InventionImportScan.ts`

Exports `scanInventionImports(workspace, paths, operation): Promise<Result<ReadonlyMap<string, readonly string[]>, AnalysisError>>`.

- For `.ts .tsx .mts .cts .js .jsx .mjs .cjs` files, collect relative specifiers from `import … from "x"`, `export … from "x"`, `import "x"`, `import("x")` and `require("x")`.
- Resolve each against the file's directory. A specifier ending in `.js`, `.mjs` or `.cjs` maps to the matching `.ts`, `.mts` or `.cts` file when that exists.
- Return workspace-relative POSIX paths, without duplicates.
- Other file types map to `[]`. A read failure is an `AnalysisInputError`.

Tests: each syntax, `.js` to `.ts` mapping, non-relative specifiers ignored, non-code files.

### 1.1.2.2.2.1.2 Source scan — NEW `src/invention/InventionSourceScan.ts`

Exports `scanSourceTree(root, operation)`. It walks `root` recursively in sorted order and skips names that start with `.` and the directories `node_modules`, `dist`, `build` and `coverage`. It keeps files with source extensions (`ts tsx js jsx mjs cjs mts cts py go rs java kt swift c h cc cpp hpp cs rb php lua dart scala m mm sh`) and returns `{ path, loc }`, with POSIX paths relative to `root` and `loc` as non-blank lines (use `countNonBlankLines` from Build files). Refuse a root that is not a directory, and more than 4000 files. Tests: filtering, sorting, counting, refusals.

### 1.1.2.2.2.2.1 Red check — NEW `src/invention/InventionRedCheck.ts`

Exports `runRedCheck(workspace, files, command, timeoutMs, signal?)` and `restoreInterruptedRedCheck(workspace): Promise<Result<number, AnalysisError>>`, where the number is the count of files restored.

- First, run `restoreInterruptedRedCheck`.
- Write `.ia/red/<random>/` copies of each file and the marker `.ia/red-pending.json`, which lists `{ file, backup }`, before stubbing.
- Write an empty string to each file, then run `runInventionTest`.
- In `finally`, copy each backup back, then remove the backups and the marker.

Tests: the originals are byte-identical afterwards; a test that ignores the file passes red; a test that imports it fails red; a planted marker with backups is restored by `restoreInterruptedRedCheck`.

### 1.1.2.2.2.2.2 Git diff — NEW `src/invention/InventionGitDiff.ts`

Exports `gitBaseCommit(workspace, operation): Promise<Result<string | null, AnalysisError>>`, which returns null outside a git work tree, and `measureEditedFiles(workspace, paths, baseCommit, operation)`. For each path:

- check that it is tracked at the base with `git cat-file -e <base>:<path>`; if it is not, return an input error: `<path> did not exist at <base>; submit new files in files.`;
- otherwise count the `+` lines of `git diff --unified=0 --no-color <base> -- <path>` whose content is non-blank, excluding `+++`;
- take `sha256` and the containment rules from `measureInventionFiles`;
- return `measure: "diff"`.

Run git through `runOwnedCommand`, as src/application/McpRegistrationGit.ts does. Tests run in a temporary git repository: they initialize it, commit, edit and measure, and cover an untracked file and a non-repository directory.

### 1.1 Engine — CHANGED

The store is `{ read, write }` from `InventionLedgerFile`, with `read` wrapped so that it calls `restoreInterruptedRedCheck` first. It adds `lock: withLedgerLock`, `appendEvent` and `readEvents`. The probe adds `imports`, `redCheck`, `measureEdits`, `baseCommit` and `scanSources`. The boundary test `tests/boundary/invention/inventionEngine.test.ts` gains:

- a leaf whose test ignores its file, refused with `tests_not_red`, with the file restored byte-identical;
- an import of a sibling's file without `depends_on`, refused with `undeclared_dependency`;
- `.ia/events.jsonl` replaying to the ledger on disk.

A new test, `tests/boundary/process/inventionConcurrency.test.ts`, starts two CLI processes at once that record knowledge on two different nodes, and checks that both land (revision +2). A new test, `tests/boundary/invention/inventionBrownfield.test.ts`, covers a temporary git repository with a committed file, start, an edit and a submit with `edited_files`, where `loc` equals the added lines.

## Surfaces and guidance

- **Tool texts (both)**:
  - Decomposition tool texts: `record_invention_knowledge` mentions `evidence_id` and `evidence_bundle`; `decide_invention_node` mentions `regroup`, `prior_art` and `expected_revision`; add `PROPOSE_INVENTION_TREE_TEXT`.
  - Build tool texts: `submit_invention_build` mentions `require_red`, `edited_files`, the import audit and `expected_revision`; `inspect_invention` names the six views.
  - Keep every existing test passing.
- **Workflow contracts**: add `propose_invention_tree` after `start_invention`.
- **MCP registration**: add `propose_invention_tree: (service, input) => service.propose(input)`.
- **CLI commands**: add `propose-invention-tree` to the JSON command table. `inspect-invention` gains `--limit`, and its `--view` description lists the six views.
- **Root**: the `propose_invention_tree` effect audit is `effects({ writesFilesystem: true, idempotent: false })`; add `CLI_COMMANDS.proposeInventionTree`; the `invent_anything` guided workflow gains an optional `propose_invention_tree` step and the build loop.
- **Skill reference** (CHANGED) and **Build loop** (NEW reference): the loop, with brief, parallel builders, `require_red`, verification and regroup. The skill reference links the build loop.
- **User guide** (CHANGED): new sections on evidence, proposals, regroup, brownfield edits, briefs and views. Update the limitations: regroup, diff measurement and cross-process locking now exist. What remains: import audit covers JavaScript and TypeScript only, the red check edits files temporarily, and the test command is still not a sandbox. If the guide passes 120 lines, move the advanced sections into the build-loop reference.

## V15: constraints recurse (added by the user)

A contingent constraint is not an end state. It is a new goal, decomposed like the root. Only an invariant ends a branch. The decision vocabulary needs no new kind:

- **Ledger schema** (CHANGED again): the `blocked` decision gains `invariant: z.boolean().exactOptional()` and `best_achievable: inventionText(4000).exactOptional()`. A `blocked` decision without `invariant: true` is contingent.
- **Status** (CHANGED): `INVENTION_NODE_STATUSES` gains `"needs_resolution"`, inserted after `"needs_decision"`. A contingent blocked node gets `needs_resolution`, and only an invariant blocked node gets `blocked`. `decompositionClosed` also treats `needs_resolution` as open, so building waits until every contingent constraint is resolved, as it does for missing knowledge and decisions.
- **Rules** (CHANGED): `INVENTION_ACTIONS` gains `"bounded"`. The first `needs_resolution` node in pre-order, taken after the `needs_knowledge` and `needs_decision` nodes, yields `resolve_blocked` with the guidance: "This constraint is a new root, not an end. Reopen this node with decide_invention_node, then decompose lifting the constraint exactly like the root: knowledge first, then split into two parts until every leaf is buildable or an atomic fact. Mark it blocked with invariant: true only when a law forbids it." When the frontier is empty and the root is incomplete because of invariant nodes, the result is `bounded` on the first such node, with the guidance: "A law bounds this invention: <constraint>. The best achievable is <best_achievable>. Reopen the affected ancestor and aim its goal at what is achievable." This keeps the root fallback.
- **Root verdict** (CHANGED): `bounded` comes only from invariant nodes, and its constraints list them. A `needs_resolution` node keeps the verdict `open`.
- **Diagram** (CHANGED): emits the extra `classDef` for `needs_resolution`. Update the pinned text.
- **Results** (in its wave-2 change): `progress` gains `needs_resolution`. The status and action enums follow automatically through their imports.
- **Progress** (in its wave-3 change): counts `needs_resolution`. **Progress phase**: `decomposing` while any node needs knowledge, a decision or resolution.
- **Requests** (in the wave-2 restructure): the `blocked` decide variant gains `invariant` (boolean, default false) and `best_achievable` (optional). The description says to use invariant only for a named law.
- **Tool texts** (wave 8): decide explains contingent versus invariant.

Tests: a contingent blocked node is `needs_resolution` and keeps decomposition open; an invariant one is `blocked`; the next action for each; the verdict for each; the diagram text.

## V16: the three questions

`knowledge.how_it_works` is optional in the Ledger schema (done). Requests and Brief carry it as noted in their sections. The `record_knowledge` guidance in Rules becomes: "Gather what is known about this node, then call record_invention_knowledge with what it is, what it does and how it works or will be built. Cite every source and mark it observed, derived or inferred." The record-knowledge tool text asks the same three questions.

## Acceptance

`replay-v2.mjs` (scratchpad) replays this tree through the built CLI. Every node gets knowledge and a decision; splits declare `depends_on` derived from their real imports. Every node with implementation files is submitted with `require_red: true`, and the import audit is always active. The root must reach `complete`. Then `readInventionEvents` plus `replayInventionEvents` must reproduce the ledger on disk exactly, and the `brief`, `diagram`, `history` and verdict outputs are checked on the final ledger.
