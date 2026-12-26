# IA v3 plan

The v3 change set decomposed with IA's own method: a binary tree whose leaves are build units with colocated tests. Requirements W1–W10 are in [spec.md](spec.md). After the leaves are built, their files join the [v2 product tree](../invent-anything-v2/plan.md#tree), which IA then replays as a whole (see Acceptance).

## Tree

```
1                        IA v3                       split  glue: surfaces wiring in existing registry files
1.1                      Engine                      split  glue: src/composition/invention.ts            CHANGED
1.1.1                    Service                     split  glue: src/application/invention/InventionService.ts   CHANGED
1.1.1.1                  Domain                      split  no glue
1.1.1.1.1                Rules and modules           split  no glue
1.1.1.1.1.1              Foundations                 split  no glue
1.1.1.1.1.1.1            Records                     split  no glue
1.1.1.1.1.1.1.1          Ledger and vocabulary       leaf   inventionLedger.ts, inventionViolation.ts      CHANGED (W3 W5 W6 W7)
1.1.1.1.1.1.1.2          Stamps and spill            leaf   inventionStatus.ts, inventionBuild.ts, inventionBuildFileRules.ts   CHANGED (W5 W7)
1.1.1.1.1.1.2            Structure                   split  no glue
1.1.1.1.1.1.2.1          Swap                        leaf   inventionSwap.ts NEW; inventionDecision.ts, inventionDecideRequest.ts CHANGED (W3)
1.1.1.1.1.1.2.2          Planned-owner audit         leaf   inventionImportAudit.ts                        CHANGED (W3)
1.1.1.1.1.2              New modules                 split  no glue
1.1.1.1.1.2.1            Analysis                    split  no glue
1.1.1.1.1.2.1.1          Languages                   split  no glue
1.1.1.1.1.2.1.1.1        Language imports            leaf   inventionLanguageImports.ts                    NEW (W8)
1.1.1.1.1.2.1.1.2        Language interface          leaf   inventionLanguageInterface.ts                  NEW (W5 W8)
1.1.1.1.1.2.1.2          Planning                    split  no glue
1.1.1.1.1.2.1.2.1        Dependency graph            leaf   inventionDependencyGraph.ts                    NEW (W2)
1.1.1.1.1.2.1.2.2        Schedules                   split  no glue
1.1.1.1.1.2.1.2.2.1      Dependency layout           leaf   inventionDependencyLayout.ts                   NEW (W2)
1.1.1.1.1.2.1.2.2.2      Waves                       leaf   inventionWaves.ts                              NEW (W4)
1.1.1.1.1.2.2            Agents and outputs          split  no glue
1.1.1.1.1.2.2.1          Agent rules                 split  no glue
1.1.1.1.1.2.2.1.1        Claims                      leaf   inventionClaims.ts                             NEW (W4)
1.1.1.1.1.2.2.1.2        Mutants                     leaf   inventionMutants.ts                            NEW (W6)
1.1.1.1.1.2.2.2          Outputs                     split  no glue
1.1.1.1.1.2.2.2.1        Evidence draft              leaf   inventionEvidenceDraft.ts                      NEW (W1)
1.1.1.1.1.2.2.2.2        Catalog and report          split  no glue
1.1.1.1.1.2.2.2.2.1      Catalog                     leaf   inventionCatalog.ts                            NEW (W9)
1.1.1.1.1.2.2.2.2.2      Report                      leaf   inventionReport.ts                             NEW (W10)
1.1.1.1.2                Schemas and guidance        split  no glue
1.1.1.1.2.1              Requests                    leaf   inventionAgentRequests.ts NEW; inventionBuildRequests.ts, inventionRequests.ts CHANGED
1.1.1.1.2.2              Results and guidance        split  no glue
1.1.1.1.2.2.1            Results                     leaf   inventionResults.ts                            CHANGED
1.1.1.1.2.2.2            Next action                 leaf   inventionNextAction.ts                         CHANGED
1.1.1.2                  Application                 split  no glue
1.1.1.2.1                Build path                  split  no glue
1.1.1.2.1.1              Ports                       leaf   InventionServiceSupport.ts, InventionBuildChanges.ts   CHANGED
1.1.1.2.1.2              Build steps                 split  no glue
1.1.1.2.1.2.1            Build checks                leaf   InventionBuildChecks.ts                        CHANGED (W5 W6)
1.1.1.2.1.2.2            Build actions               split  no glue
1.1.1.2.1.2.2.1          Build workflow              leaf   InventionBuildWorkflow.ts                      CHANGED (W5 W6)
1.1.1.2.1.2.2.2          Build submission            leaf   InventionBuildSubmission.ts                    CHANGED (W4)
1.1.1.2.2                New workflows               split  no glue
1.1.1.2.2.1              Agent workflows             split  no glue
1.1.1.2.2.1.1            Gather workflow             leaf   InventionGatherWorkflow.ts                     NEW (W1)
1.1.1.2.2.1.2            Claim workflow              leaf   InventionClaimWorkflow.ts                      NEW (W4)
1.1.1.2.2.2              Views and catalog           split  no glue
1.1.1.2.2.2.1            Catalog workflow            leaf   InventionCatalogWorkflow.ts                    NEW (W9)
1.1.1.2.2.2.2            Proposal and inspection     split  no glue
1.1.1.2.2.2.2.1          Proposal workflow           leaf   InventionProposalWorkflow.ts                   CHANGED (W2)
1.1.1.2.2.2.2.2          Inspection views            leaf   InventionInspection.ts, InventionInspectWorkflow.ts   CHANGED (W4 W10)
1.1.2                    Adapters                    split  no glue
1.1.2.1                  Checkers                    split  no glue
1.1.2.1.1                File staging                leaf   InventionFileStage.ts NEW; InventionRedCheck.ts CHANGED (W6)
1.1.2.1.2                Probes                      split  no glue
1.1.2.1.2.1              Mutation check              leaf   InventionMutationCheck.ts                      NEW (W6)
1.1.2.1.2.2              Interface digest            leaf   InventionInterfaceDigest.ts                    NEW (W5)
1.1.2.2                  Stores and scans            split  no glue
1.1.2.2.1                Import scan                 leaf   InventionImportScan.ts                         CHANGED (W8)
1.1.2.2.2                Files                       split  no glue
1.1.2.2.2.1              Claims file                 leaf   InventionClaimsFile.ts                         NEW (W4)
1.1.2.2.2.2              Catalog file                leaf   InventionCatalogFile.ts                        NEW (W9)
1.2                      Surfaces                    split  no glue
1.2.1                    Contracts                   split  no glue
1.2.1.1                  Tool texts                  leaf   inventionAgentToolTexts.ts NEW; decomposition and build texts CHANGED
1.2.1.2                  Tool contracts              leaf   inventionToolContracts.ts, registerInventionTools.ts   CHANGED
1.2.2                    CLI, guidance and proof     split  no glue
1.2.2.1                  CLI and root                leaf   inventionAgentCommands.ts NEW; inventionCommands.ts, cliCommandNames.ts, toolEffects.ts, promptContracts.ts CHANGED
1.2.2.2                  Docs and boundary tests     split  no glue
1.2.2.2.1                Docs                        leaf   skill reference, build loop, user guide        CHANGED
1.2.2.2.2                Boundary tests              leaf   tests/boundary/invention/inventionV3.test.ts, tests/boundary/process/inventionClaims.test.ts   NEW
```

Domain files are in `src/domain/invention/`, application files in `src/application/invention/`, adapters in `src/invention/`, and texts and contracts in `src/contracts/invention/`.

## Conventions

The [v2 Conventions](../invent-anything-v2/plan.md#conventions) apply in full, including the memory budget: never `npx tsc`, only `npm run typecheck`, and at most three builders at once. Changes for v3:

- **Spill allowance (W7).** 120 non-blank lines is the target per leaf. A leaf's files may spill up to 240 lines without stopping. Over 240, stop and report.
- **Ports use function properties** (`readonly name?: (...) => ...`), never method signatures, as the store and probe already do. In tests, type a lock or any generic member with the port's own function type and keep a separate `vi.fn` spy for assertions, because `vi.fn` erases generic signatures.
- **New rule names**, all in Rule vocabulary: `tree_order`, `not_swappable`, `claimed_elsewhere`, `nothing_to_claim`, `tests_weak`.
- **New stored fields are `.exactOptional()`**, and their absence means the v2 behavior. Old ledgers stay valid.

## Domain

### 1.1.1.1.1.1.1.1 Ledger and vocabulary — CHANGED

`inventionLedger.ts`:

- Export `INVENTION_NODE_LOC_SPILL_LIMIT = 2 * INVENTION_NODE_LOC_LIMIT` (240). `estimated_loc` stays capped at 120.
- The buildable decision gains `files: z.array(<the existing workspace-relative path schema>).min(1).max(16).exactOptional()`: the node's planned implementation files.
- The build record gains:
  - `interface_digest: z.string().regex(/^[a-f0-9]{64}$/u).exactOptional()`;
  - `interface_id: z.int().min(1).exactOptional()`;
  - `mutation: z.strictObject({ mutants: z.int().min(0), killed: z.int().min(0) }).exactOptional()`, refined so that `killed <= mutants`.

`inventionViolation.ts` adds the five rule names above.

### 1.1.1.1.1.1.1.2 Stamps and spill — CHANGED

- `inventionStatus.ts` exports `interfaceStampOf(node): number | null`: the passing build's `interface_id ?? build_id`, or null.
- It also exports `upstreamStampsOf(ledger, node): (number | null)[]`. Each child of a split gives `passingBuildId(child)`, and each `depends_on` entry gives `interfaceStampOf(upstream)`, in the order of `upstreamIdsOf`.
- `isBuiltAgainstCurrentUpstream` compares the recorded `upstream_build_ids` with `upstreamStampsOf`. A build with no `interface_id` stamps as its `build_id`, so old ledgers keep their meaning.
- `inventionBuild.ts`:
  - `InventionBuildOutcome` gains optional `interface_digest` and `mutation`.
  - `recordBuild` records `upstream_build_ids: upstreamStampsOf(ledger, node)`.
  - When the outcome has an `interface_digest`, it records `interface_id`. If the node's previous build passed with the same digest, that is `previous.interface_id ?? previous.build_id`; otherwise it is the new `build_id`.
- `inventionBuildFileRules.ts` refuses with `loc_limit` only above `INVENTION_NODE_LOC_SPILL_LIMIT`. The message is "Files hold N lines, over the spill limit of 240 (target 120); split the node." It also exports `isSpilled(loc)`, which is true when `loc > INVENTION_NODE_LOC_LIMIT`.

Tests:

- A rebuild with the same digest keeps the interface id, and a `depends_on` dependent stays `complete`.
- A rebuild with a new digest makes the dependent `ready_to_build`.
- Rebuilding a child always makes its parent split `ready_to_build`.
- 200 lines is accepted and 241 is refused.

### 1.1.1.1.1.1.2.1 Swap — NEW `inventionSwap.ts`

Exports `swapSubtrees(ledger, a, b): Result<InventionLedger, InventionViolation>`.

- Refuse with `not_swappable` when `a === b`, when either is the root, or when one contains the other.
- Remap every node id: an id equal to `a`, or starting with `a + "."`, takes `b` as its prefix, and the same the other way round. Rewrite the keys, each `node_id`, and every `depends_on` entry in every decision.
- Keep each node's knowledge, decision and build unchanged. Parent splits become stale on their own, because their children's build ids are recorded under the new positions.
- Then, for every decision with `depends_on`, require `precedesInPostOrder(dep, id)`. Otherwise refuse with `tree_order`, naming the first offending pair.
- Bump `revision`.

`inventionDecideRequest.ts`:

- New decision `{ kind: "swap", with: <node id> }`.
- The buildable decision accepts optional `files`.
- `decisionInputOf` passes `swap` through unchanged.

`inventionDecision.ts` dispatches `swap` to `swapSubtrees(ledger, nodeId, decision.with)`. The event command schema reuses the decide request, so replay applies swaps too; add a replay test.

### 1.1.1.1.1.1.2.2 Planned-owner audit — CHANGED `inventionImportAudit.ts`

- The owner of a path is the node whose build files include it. Failing that, it is the node whose buildable decision's `files` lists it.
- For an owner that is not in `upstreamClosure`:
  - If `!precedesInPostOrder(owner, nodeId)`, refuse with `tree_order`: "File F imports T, planned for node O, which is built after N. Swap or regroup so O comes first, or move the shared code into a node upstream of N."
  - Otherwise refuse with `undeclared_dependency` as before.

### 1.1.1.1.1.2.1.1.1 Language imports — NEW `inventionLanguageImports.ts` (pure)

- `languageOf(path): "typescript" | "python" | "go" | "rust" | null`. The TS family is `.ts .tsx .mts .cts .js .jsx .mjs .cjs`.
- `importSpecifiers(language, text): string[]` returns the raw specifiers in source order, without duplicates:
  - **TS/JS:** move the v2 regex here; static `from "..."`, side-effect `import "..."`, `export ... from`, `require("...")` and dynamic `import("...")` with literal strings.
  - **Python:** `import a.b, c as d` gives `a.b` and `c`; `from .x import y` gives `.x`; `from .. import y` gives `..y`; `from a.b import c` gives `a.b`.
  - **Go:** single `import "x/y"`, aliased `import n "x/y"`, and grouped `import ( ... )` blocks.
  - **Rust:** `mod name;` gives `mod:name`; `use crate::a::b::C;` gives `crate::a::b::C`, likewise for `super::` and `self::`; skip external crates.
- `candidatePaths(language, fromFile, specifier, context: { goModule?: string }): string[]` returns workspace-relative POSIX candidates in priority order. The caller keeps the first that exists.
  - **TS/JS:** a relative specifier resolved against `fromFile`'s directory, plus its TS twin (`.js` gives `.ts`, `.jsx` gives `.tsx`, `.mjs` gives `.mts`, `.cjs` gives `.cts`).
  - **Python:** leading dots climb from `fromFile`'s directory, and dotted names become path segments. Candidates are `<p>.py` and `<p>/__init__.py`. An absolute module resolves from the workspace root.
  - **Go:** a specifier equal to `goModule` or under `goModule + "/"` gives `dir:<relative dir>`. Anything else gives nothing.
  - **Rust:** `mod:name` gives `<dir>/name.rs` and `<dir>/name/mod.rs`, where `<dir>` is the file's directory for `mod.rs`, `lib.rs` and `main.rs`, and `<dir>/<stem>` otherwise. `crate::a::b::C` tries `src/a/b/C.rs`, `src/a/b/C/mod.rs`, `src/a/b.rs`, `src/a/b/mod.rs`, `src/a.rs` and `src/a/mod.rs`, from longest to shortest. `super::` and `self::` resolve relative to the module's directory in the same way.

### 1.1.1.1.1.2.1.1.2 Language interface — NEW `inventionLanguageInterface.ts` (pure)

`publicInterface(language | null, text): string[] | null` returns the normalized public API lines, with whitespace collapsed and sorted. It returns null for unknown languages, which means "digest the whole content".

- **TS/JS:** each `export` declaration's head, up to the first top-level `{`, `=` or `;` at the end of the line, with types kept. Also `export { ... }`, `export * from` and `export default` lines, and full `export type` and `export interface` declarations (the head and body up to their closing brace at depth 0).
- **Python:** top-level `def` and `class` lines whose names don't start with `_`, and an `__all__` assignment.
- **Go:** top-level `func` with a capitalized name (with receiver), and `type`, `const` and `var` with capitalized names.
- **Rust:** lines starting with `pub fn`, `pub struct`, `pub enum`, `pub trait`, `pub type`, `pub const`, `pub static`, `pub mod` or `pub use`, up to `{` or `;`.

Tests: renaming a private helper or changing a function body leaves the interface unchanged; changing an exported signature changes it.

### 1.1.1.1.1.2.1.2.1 Dependency graph — NEW `inventionDependencyGraph.ts` (pure)

`orderUnits(files: readonly { path: string; loc: number }[], imports: ReadonlyMap<string, readonly string[]>): { units: { paths: string[]; loc: number }[]; edges: [from: number, to: number][] }`

- Use Tarjan's algorithm, iteratively with no recursion, to collapse strongly connected files into units.
- Order the units dependencies-first with a stable tie-break by first path. An edge `[i, j]` means unit `i` imports unit `j`, and `j < i` always.
- Ignore imports of files that are not in `files`.

### 1.1.1.1.1.2.1.2.2.1 Dependency layout — NEW `inventionDependencyLayout.ts` (pure)

`dependencyProposal(ordered, name, limit = INVENTION_NODE_LOC_LIMIT): InventionProposedNode[]` (the v2 proposal node shape from Results, in pre-order).

- Recursive contiguous bisection of the ordered unit list.
- A range whose total `loc <= limit` becomes a buildable leaf. Its `files` are the units' paths, `estimated_loc` is the total and `kind` is `"buildable"`.
- A single unit over the limit becomes an `"undecided"` leaf with the goal "Split <paths> (N lines)".
- Otherwise, cut at the index `k` that minimizes `crossing(k) + |left(k) - right(k)| / total`. `crossing(k)` is the number of edges from the right part into the left part.
- Ids are positional (`1`, `1.1`, `1.2`, …).
- A split's glue is "no glue; both children's tests together".
- Titles come from the longest common directory of the range, or the file stem for a single file. Duplicate sibling titles are suffixed " (2)".
- A leaf's `depends_on` lists the leaves that own the units it imports. They always precede it.

### 1.1.1.1.1.2.1.2.2.2 Waves — NEW `inventionWaves.ts` (pure)

`inventionWaves(ledger, statuses): { waves: { wave: number; node_ids: string[]; estimated_loc: number }[]; unschedulable: string[] }`

- Simulate from the set of `complete` nodes. Wave `k` holds every non-complete node whose decision is `buildable` or `split` and whose upstream ids (`upstreamIdsOf`) are all complete or scheduled in earlier waves, in pre-order.
- Stop when a wave is empty. Nodes that are left (under `needs_*`, `blocked` or a contingent constraint) are `unschedulable`.
- `estimated_loc` sums the buildable estimates.

### 1.1.1.1.1.2.2.1.1 Claims — NEW `inventionClaims.ts` (pure)

- `InventionClaim = { node_id; agent; claimed_at: string; expires_at: string }` (ISO times), with a Zod schema and `inventionClaimsSchema = z.array(...).max(512)`.
- `liveClaims(claims, now: Date)` keeps the claims that haven't expired.
- `claimNode(claims, statuses, request: { node_id?; agent; now: Date; ttl_ms }): Result<{ claim; claims }, InventionViolation>`:
  - With `node_id`: the node must be `ready_to_build`; otherwise refuse with `unknown_node` or `not_ready`, using the existing names if present (else `nothing_to_claim`). A live claim by another agent is refused with `claimed_elsewhere`, naming that agent and its expiry. The same agent renews.
  - Without `node_id`: take the first `ready_to_build` node in pre-order that has no live claim from another agent. If there is none, refuse with `nothing_to_claim`.
  - Expired claims are dropped from the returned list.
- `releaseClaim(claims, node_id, agent)` removes that agent's claim; releasing another agent's claim is refused with `claimed_elsewhere`.
- `claimBlocks(claims, node_id, agent | undefined, now)` returns a `claimed_elsewhere` violation when a live claim belongs to a different agent, or when one exists and `agent` is undefined; otherwise it returns null.

### 1.1.1.1.1.2.2.1.2 Mutants — NEW `inventionMutants.ts` (pure)

`generateMutants(text: string, max: number): { line: number; operator: string; text: string }[]`, deterministic.

- Skip blank lines, comment-only lines (`//`, `#`, `*`, `/*`) and import or `use` lines. Ignore matches inside string literals on a line (a simple quote-state scan).
- Candidate operators per line, in order:
  - `===` ↔ `!==`, then `==` ↔ `!=` (not part of `===`);
  - `<=` → `>`, `>=` → `<`, `<` → `>=`, `>` → `<=`;
  - `&&` ↔ `||`, `and` ↔ `or`;
  - `true` ↔ `false`, `True` ↔ `False`;
  - a standalone integer literal `n` → `n + 1`.

  Each candidate mutates only its first match on that line.

- Collect all candidates in line order, then pick `max` of them spread evenly. When there are at most `max`, take all.
- `text` is the whole file with one mutation applied.

### 1.1.1.1.1.2.2.2.1 Evidence draft — NEW `inventionEvidenceDraft.ts` (pure)

`draftKnowledgeFromEvidence(records: readonly DraftRecord[], title: string): { what_it_is; what_it_does; how_it_works; sources; gaps: string[] }`

`DraftRecord` is the minimal Evidence shape: `evidence_id`, `operation`, `predicate_type`, `confidence`, `limitations`, `subject: { format?: string } | null` and `normalized_result: unknown`.

For `inspect_artifact` records, parse `normalized_result` with `artifactInspectionResultSchema.safeParse` from `src/domain/artifactInspection.ts`:

- **what_it_is:** "<title>: a <root_format> artifact (sha256 <first 12>)".
- **what_it_does:** the hypotheses' statements joined, each followed by its confidence.
- **how_it_works:** observations grouped by kind (`root-manifest`, `container-header`, `reconstruction`, `integrity`) as "kind: subject".
- **gaps:** each unexplored branch as "<detail> (next probe: <operation> — <rationale>)", and each contradiction's statement.

Other records give generic lines: what_it_is from the first `subject.format`; what_it_does and how_it_works as "<operation> observed <predicate_type>". Their limitations are added to gaps.

- **sources:** one per record, `{ basis: record.confidence, reference: "<operation>: <predicate_type>", evidence_id }`.
- When an answer has no specific content, it says so plainly ("No evidence describes how it works yet."), and the question is listed in `gaps`.
- Each text is capped to the knowledge schema's maximum length.

### 1.1.1.1.1.2.2.2.2.1 Catalog — NEW `inventionCatalog.ts` (pure)

- `inventionCatalogEntrySchema`:
  - `entry_id`: sha256 hex of `workspace + "\n" + node_id + "\n" + the files' sha256 joined`;
  - `invention`, `node_id`, `title`, `goal`, `interface`;
  - `files: [{ path, sha256, loc }]`;
  - `test_command`, `workspace` and `published_at`.
- `catalogEntries(ledger, workspace, at: string)` gives entries for every buildable leaf whose build passed, in pre-order.
- `searchCatalog(entries, query, limit)`:
  - Tokenize lowercased on non-alphanumerics, dropping tokens shorter than 2 characters.
  - Score is 3 × title overlap + 2 × interface overlap + goal overlap. Keep entries with a score above 0, sorted by score, then latest `published_at`, then `entry_id`.
  - Deduplicate by `entry_id`, keeping the latest.

### 1.1.1.1.1.2.2.2.2.2 Report — NEW `inventionReport.ts` (pure)

`inventionReport(ledger, statuses, events?: readonly InventionEvent[]): string` returns Markdown:

1. `# <name>`, the goal, the verdict kind with its constraints, and the progress line.
2. `## Tree`: an indented list in pre-order: "`id` Title — status", plus for built nodes "N lines" (with "spilled" when over 120) and "mutation k/n".
3. `## Constraints`: blocked nodes with their constraint, invariant or contingent, and the best achievable.
4. `## Knowledge sources`: counts by basis and the number citing `evidence_id`.
5. `## History`: when events are given, the event count, builds, failed builds and the first and last time.

## Schemas and guidance

### 1.1.1.1.2.1 Requests

New `inventionAgentRequests.ts`:

- `gatherInventionKnowledgeInputSchema`: `{ workspace, node_id, target?, evidence_bundle?, apply: z.boolean().default(false), expected_revision? }`. A refinement requires exactly one of `target` and `evidence_bundle`; local path schemas as elsewhere.
- `claimInventionNodeInputSchema`: `{ workspace, agent: 1–64 chars, node_id?, release: default false, ttl_ms: int 60_000–86_400_000, default 1_800_000 }`. `release` requires `node_id`.
- `publishInventionInputSchema`: `{ workspace, catalog: local path }`.
- `searchInventionCatalogInputSchema`: `{ catalog, query: 1–500 chars, limit: 1–50, default 10 }`.

`inventionBuildRequests.ts`:

- `submitInventionBuildInputSchema` gains `require_mutation: z.strictObject({ min_score: z.number().min(0).max(1).default(0.6), max_mutants: z.int().min(1).max(20).default(8) }).exactOptional()` and `agent?` (1–64 chars).
- The inspect `view` enum gains `"waves"`, `"report"` and `"claims"`.

`inventionRequests.ts` re-exports the new file.

### 1.1.1.1.2.2.1 Results

`inventionResultSchema` gains, all `.exactOptional()`:

- `gathered: { bundle: string, draft: { what_it_is, what_it_does, how_it_works, sources }, gaps: string[], records: int }`;
- `waves` and `unschedulable` (the Waves shape);
- `claim` and `claims` (the Claims shapes);
- `report: string`;
- `catalog_matches: entry[]` and `published: int`.

The build report gains `interface_id?`, `mutation?` and `spilled?: boolean`. If the file passes 240 lines, move the agent shapes into `inventionAgentResults.ts` and merge them.

Found by the Dependency layout builder:

- `inventionProposedNodeSchema` gains `files: string[]` and `depends_on: string[]`, both `.exactOptional()`. Dependency layout exports `InventionDependencyNode`, which already carries them, and its local type collapses to the schema type.
- **Proposal apply** (`inventionProposalApply.ts`, CHANGED) maps a proposed buildable leaf's `files` to the buildable decision's planned `files` and its `depends_on` to the decision's `depends_on`, instead of `[]`. A single `file` still works as before.

### 1.1.1.1.2.2.2 Next action

- The `record_knowledge` guidance adds: "or call gather_invention_knowledge with a target or an exported evidence bundle to draft it from REA evidence".
- The `build` guidance adds: "With several builders, each calls claim_invention_node first and passes the same agent to submit_invention_build."

Keep the file within the spill limit.

## Application

### 1.1.1.2.1.1 Ports — CHANGED

- The store (`InventionServiceSupport.ts`) gains optional:
  - `readClaims(workspace, operation)`;
  - `writeClaims(workspace, claims, operation)`;
  - `appendCatalog(catalog, entries, operation)`;
  - `readCatalog(catalog, operation)`.
- The probe (`InventionBuildChanges.ts`) gains optional:
  - `mutationCheck(workspace, files, command, options: { timeoutMs; maxMutants; signal? })`, returning `{ mutants, killed, survivors: { file; line; operator }[] }`;
  - `interfaceDigest(workspace, files, operation)`, returning a sha256 string;
  - `analyzeTarget(target, signal?)`, returning `Result<readonly Evidence[], AnalysisError>`;
  - `writeEvidenceBundle(path, records, operation)`.

All of them are function properties.

### 1.1.1.2.1.2.1 Build checks — CHANGED

- `requireMutation(probe, request, implementation, signal)` returns `Result<{ mutants; killed } | undefined, AnalysisError>`:
  - Without `require_mutation`, it returns `ok(undefined)`. Without `probe.mutationCheck`, it is an input error.
  - Zero mutants is accepted as `{ 0, 0 }`.
  - A `killed / mutants` below `min_score` is refused with `tests_weak`, listing up to 5 survivors as "file:line operator".
- `digestInterface(probe, workspace, implementation)` returns `ok(undefined)` when the probe lacks `interfaceDigest`.

### 1.1.1.2.1.2.2.1 Build workflow — CHANGED

After the red check, run `requireMutation`. After the tests pass, run `digestInterface`. The outcome carries `mutation` and `interface_digest`, and the build report carries `spilled`.

### 1.1.1.2.1.2.2.2 Build submission — CHANGED

Inside `exclusive`, when `store.readClaims` exists:

- Refuse a build blocked by `claimBlocks`.
- After a passing build is recorded, remove the claims on that node with `writeClaims`.

### 1.1.1.2.2.1.1 Gather workflow — NEW

`gatherInWorkspace(context, request, signal?)`:

1. Load the ledger, which must exist, and find the node.
2. With `target`:
   - require `probe.analyzeTarget` and `probe.writeEvidenceBundle`;
   - analyze the target;
   - write the bundle to `<workspace>/.ia/evidence/<node_id>.json`, overwriting.
3. Read the bundle with `readImmutableEvidenceBundle` (from either source) and draft from its records using the node's title.
4. Without `apply`, return the projection plus `gathered`.
5. With `apply` and an empty bundle (no records, so no sources), refuse with an input error on `["apply"]`: "The evidence holds no records to cite; gather from another target or record knowledge by hand."
6. With `apply`, record knowledge through `recordKnowledgeInWorkspace` with the draft's three answers, its sources, `evidence_bundle` set to the bundle path and `expected_revision` passed through. Return that result plus `gathered`.

Draft sources cite the sealed records themselves. Hypothesis basis ids point at `inventory_artifact` substeps nested inside the inspection, which a one-record bundle does not hold.

### 1.1.1.2.2.1.2 Claim workflow — NEW

`claimInWorkspace(context, request)`:

- Run under `exclusive` and require `store.readClaims` and `store.writeClaims`.
- Load the ledger and statuses, then release or claim with `now = new Date()`.
- Write the claims.
- Return the projection with `claim` (when claiming), `claims` (live ones) and `brief` (the claimed node's brief, from the v2 Brief).

### 1.1.1.2.2.2.1 Catalog workflow — NEW

- `publishInWorkspace(context, request)`: load the ledger, build `catalogEntries(ledger, workspace, now)` and append them with `store.appendCatalog`. Return the projection with `published`.
- `searchInCatalog(context, request)`: read the entries with `store.readCatalog`, run `searchCatalog`, and return `{ catalog_matches }` inside a minimal result. Follow how inspect results without a ledger are shaped, or require a workspace-less result variant in Results.

### 1.1.1.2.2.2.2.1 Proposal workflow — CHANGED

- `strategy` (`"dependency"` by default, or `"directory"`) is added to the propose request in `inventionStartRequests.ts`.
- With `"dependency"`, scan sources, then call `probe.imports` over the scanned paths. If the probe lacks `imports`, fall back to `"directory"` and say so in a limitation string on the result.
- Then call `orderUnits` and `dependencyProposal`.

### 1.1.1.2.2.2.2.2 Inspection views — CHANGED

- `"waves"` returns `inventionWaves`.
- `"report"` returns `inventionReport`, with events when `store.readEvents` exists.
- `"claims"` reads live claims through `store.readClaims`, which the inspect workflow loads like history.

## Adapters

### 1.1.2.1.1 File staging — NEW `InventionFileStage.ts`, CHANGED `InventionRedCheck.ts`

Move `stage` and the restore logic out of Red check, unchanged: the `.ia/red-pending.json` marker and backups under `.ia/red/<run>`. Export:

- `stageFiles(workspace, files)`, which returns the absolute targets;
- `restoreInterruptedStage(workspace)`;
- `finishStage(workspace)`, which restores from the backups and removes the marker and the run directory.

Red check keeps its exports and behavior and keeps `restoreInterruptedRedCheck` as an alias. All existing Red check tests still pass.

### 1.1.2.1.2.1 Mutation check — NEW `InventionMutationCheck.ts`

`runMutationCheck(workspace, files, command, { timeoutMs, maxMutants, signal })`:

1. Restore any interrupted stage, then stage the files.
2. Generate mutants per file and spread `maxMutants` across the files round-robin.
3. For each mutant, write its text, run the test command with `runInventionTest`, count it killed when the exit code is not 0 or the run times out, and write the original back.
4. Always `finishStage`.

It returns survivors with their file, line and operator.

### 1.1.2.1.2.2 Interface digest — NEW `InventionInterfaceDigest.ts`

`digestInventionInterface(workspace, files, operation)` reads each file inside the workspace. It takes `publicInterface(languageOf(path), text)`, or the content's sha256 when that is null, and hashes the sorted `path + "\n" + lines` blocks with sha256.

### 1.1.2.2.1 Import scan — CHANGED

- Use Language imports for every supported language. Read `go.mod`'s `module` line once per scan when Go files are present.
- Resolve candidates in order. Expand a `dir:` candidate to that directory's `.go` files, excluding `_test.go`.
- Report workspace-relative paths as before. Paths that don't resolve are ignored, as in v2.

### 1.1.2.2.2.1 Claims file — NEW `InventionClaimsFile.ts`

- `readInventionClaims(workspace, operation)` returns `[]` when `.ia/claims.json` is missing. It validates with `inventionClaimsSchema`, and invalid content is an input error.
- `writeInventionClaims(workspace, claims, operation)` writes atomically, through a temporary file and a rename.

### 1.1.2.2.2.2 Catalog file — NEW `InventionCatalogFile.ts`

- `appendInventionCatalog(catalog, entries, operation)` creates the parent directory and appends one JSON line per entry.
- `readInventionCatalog(catalog, operation)` returns `[]` when the file is missing, and refuses when it exceeds 16 MiB. A line that fails the schema is an input error naming the line number.

### 1.1 Engine glue — CHANGED `src/composition/invention.ts`

- Wire the new store and probe members.
- `analyzeTarget` dynamically imports `./directAnalysis.js`, calls `createDirectAnalysis(process.env).runProviderAnalysis(target, "inspect_artifact", { integrity_policy: "fail" }, undefined, signal)` and returns `[evidence]`.
- `writeEvidenceBundle` calls `createImmutableEvidenceBundle(records)` and REA's `writeEvidenceBundle`. Keep the CLI startup import test green; the imports stay lazy.

### 1.1.1 Service glue — CHANGED

New methods: `gather(input, signal?)`, `claim(input)`, `publish(input)` and `searchCatalog(input)`. The file may spill past 120 lines.

## Surfaces

- **Tool texts:** a new `inventionAgentToolTexts.ts` holds the four new tools' descriptions. The decomposition texts gain swap, planned `files` and spill. The build texts gain `require_mutation`, `agent`, the interface cutoff and the views waves, report and claims.
- **Tool contracts:** four tools after the existing six: `gather_invention_knowledge`, `claim_invention_node`, `publish_invention_to_catalog` and `search_invention_catalog`. MCP registration adds their calls.
- **CLI and root:**
  - A new `inventionAgentCommands.ts` registers the four JSON commands, and the inspect `--view` enum gains the three views.
  - `cliCommandNames` adds the four names.
  - `toolEffects`:
    - `gather`: writes the filesystem, not idempotent;
    - `claim`: writes the filesystem, not idempotent;
    - `publish`: writes the filesystem, not idempotent;
    - `search`: read-only, idempotent.
  - The guided workflow adds an optional gather step and the claim loop for parallel builders.
- **Docs:** the skill reference, the build loop (claims, waves, mutation, spill) and the user guide. The guidance conformance test lists ten tools.
- **Boundary tests:**
  - gather from a real small artifact (a zip built in the test), including the evidence check on apply;
  - a mutation check over real files with a weak and a strong test;
  - interface cutoff over the real probe;
  - the report and waves views;
  - two CLI processes claiming the next node at once getting different nodes;
  - a dependency proposal over a temp tree mixing TS and Python.

## Waves

Each wave has at most three builders. A builder may take more than one leaf, in tree order.

| Wave | Builder A                                                                         | Builder B                                      | Builder C                                             |
| ---- | --------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| 1    | Ledger and vocabulary, then Stamps and spill                                      | Language imports, Language interface           | Dependency graph, Dependency layout, Waves            |
| 2    | Swap, Planned-owner audit                                                         | Claims, Mutants, Catalog, Report               | Evidence draft                                        |
| 3    | Requests, Results, Next action                                                    | File staging, Mutation check, Interface digest | Import scan, Claims file, Catalog file                |
| 4    | Ports (by the planner first), then Build checks, Build workflow, Build submission | Gather workflow, Claim workflow                | Catalog workflow, Proposal workflow, Inspection views |
| 5    | Service and Engine glue                                                           | Tool texts, Tool contracts                     | CLI and root                                          |
| 6    | Docs                                                                              | Boundary tests                                 |                                                       |

## Product tree

The whole product after v3: the [v2 tree](../invent-anything-v2/plan.md#tree) with every v3 file added. It stays binary, and it is in build order, so every import points at a node built earlier. New levels keep the tree binary where a v2 leaf gained a sibling. IA replays this tree as its acceptance test.

```
1                            IA: Invent Anything        split  glue: registry wiring in existing files   CHANGED
1.1                          Engine                     split  glue: src/composition/invention.ts        CHANGED
1.1.1                        Service core               split  glue: src/application/invention/InventionService.ts   CHANGED
1.1.1.1                      Foundations                split  no glue; both children's tests together
1.1.1.1.1                    Core                       split  no glue; both children's tests together   NEW level
1.1.1.1.1.1                  Method                     split  glue: src/domain/invention/inventionMethod.ts
1.1.1.1.1.1.1                Model                      split  glue: src/domain/invention/inventionModel.ts   CHANGED
1.1.1.1.1.1.1.1              Schema and shape           split  no glue; both children's tests together   NEW level
1.1.1.1.1.1.1.1.1            Ledger schema              leaf   src/domain/invention/inventionLedger.ts   CHANGED
1.1.1.1.1.1.1.1.2            Tree shape                 leaf   src/domain/invention/inventionTreeShape.ts
1.1.1.1.1.1.1.2              Rule vocabulary            leaf   src/domain/invention/inventionViolation.ts   NEW
1.1.1.1.1.1.2                Rules                      split  glue: src/domain/invention/inventionNextAction.ts   CHANGED
1.1.1.1.1.1.2.1              Top-down rules             split  no glue; both children's tests together
1.1.1.1.1.1.2.1.1            Understanding              leaf   src/domain/invention/inventionUnderstanding.ts
1.1.1.1.1.1.2.1.2            Decision                   split  glue: src/domain/invention/inventionDecision.ts   CHANGED
1.1.1.1.1.1.2.1.2.1          Structure rules            split  no glue; both children's tests together   NEW level
1.1.1.1.1.1.2.1.2.1.1        Split rule                 leaf   src/domain/invention/inventionSplitRule.ts
1.1.1.1.1.1.2.1.2.1.2        Reshape                    split  no glue; both children's tests together   NEW (v3)
1.1.1.1.1.1.2.1.2.1.2.1      Regroup                    split  no glue; both children's tests together   NEW
1.1.1.1.1.1.2.1.2.1.2.1.1    Renumber                   leaf   src/domain/invention/inventionRenumber.ts   NEW
1.1.1.1.1.1.2.1.2.1.2.1.2    Regroup rule               leaf   src/domain/invention/inventionRegroup.ts   NEW
1.1.1.1.1.1.2.1.2.1.2.2      Swap                       leaf   src/domain/invention/inventionSwap.ts   NEW (v3 W3)
1.1.1.1.1.1.2.1.2.2          Leaf rules                 leaf   src/domain/invention/inventionLeafRules.ts
1.1.1.1.1.1.2.2              Bottom-up rules            split  no glue; both children's tests together
1.1.1.1.1.1.2.2.1            Status and schedules       split  no glue; both children's tests together   NEW (v3)
1.1.1.1.1.1.2.2.1.1          Status                     leaf   src/domain/invention/inventionStatus.ts
1.1.1.1.1.1.2.2.1.2          Schedules                  split  no glue; both children's tests together   NEW (v3)
1.1.1.1.1.1.2.2.1.2.1        Waves                      leaf   src/domain/invention/inventionWaves.ts   NEW (v3 W4)
1.1.1.1.1.1.2.2.1.2.2        Claims                     leaf   src/domain/invention/inventionClaims.ts   NEW (v3 W4)
1.1.1.1.1.1.2.2.2            Build rules                split  glue: src/domain/invention/inventionBuild.ts   CHANGED
1.1.1.1.1.1.2.2.2.1          Admission and files        split  no glue; both children's tests together   NEW level
1.1.1.1.1.1.2.2.2.1.1        Build admission            leaf   src/domain/invention/inventionBuildAdmission.ts
1.1.1.1.1.1.2.2.2.1.2        Build file rules           leaf   src/domain/invention/inventionBuildFileRules.ts
1.1.1.1.1.1.2.2.2.2          Import audit               leaf   src/domain/invention/inventionImportAudit.ts   NEW
1.1.1.1.1.2                  Workflow parts             split  glue: src/application/invention/InventionServiceSupport.ts   CHANGED
1.1.1.1.1.2.1                Workflow contracts         split  glue: src/contracts/invention/inventionToolContracts.ts   CHANGED
1.1.1.1.1.2.1.1              Schemas                    split  no glue; both children's tests together
1.1.1.1.1.2.1.1.1            Requests                   split  glue: src/domain/invention/inventionRequests.ts   CHANGED (reopened leaf)
1.1.1.1.1.2.1.1.1.1          Request parts              split  no glue; both children's tests together   NEW
1.1.1.1.1.2.1.1.1.1.1        Request fields             leaf   src/domain/invention/inventionRequestFields.ts   NEW
1.1.1.1.1.2.1.1.1.1.2        Decide request             leaf   src/domain/invention/inventionDecideRequest.ts   NEW
1.1.1.1.1.2.1.1.1.2          Other requests             split  no glue; both children's tests together   NEW
1.1.1.1.1.2.1.1.1.2.1        Build requests             leaf   src/domain/invention/inventionBuildRequests.ts   NEW
1.1.1.1.1.2.1.1.1.2.2        Entry requests             split  no glue; both children's tests together   NEW (v3)
1.1.1.1.1.2.1.1.1.2.2.1      Start requests             leaf   src/domain/invention/inventionStartRequests.ts   NEW
1.1.1.1.1.2.1.1.1.2.2.2      Agent requests             leaf   src/domain/invention/inventionAgentRequests.ts   NEW (v3)
1.1.1.1.1.2.1.1.2            Records                    split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.1.1.2.1          Result parts               split  no glue; both children's tests together   NEW (v3)
1.1.1.1.1.2.1.1.2.1.1        Catalog                    leaf   src/domain/invention/inventionCatalog.ts   NEW (v3 W9)
1.1.1.1.1.2.1.1.2.1.2        Results                    leaf   src/domain/invention/inventionResults.ts   CHANGED
1.1.1.1.1.2.1.1.2.2          Events                     leaf   src/domain/invention/inventionEvents.ts   NEW
1.1.1.1.1.2.1.2              Tool texts                 split  no glue; both children's tests together
1.1.1.1.1.2.1.2.1            Core tool texts            split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.1.2.1.1          Decomposition tool texts   leaf   src/contracts/invention/inventionDecompositionToolTexts.ts   CHANGED
1.1.1.1.1.2.1.2.1.2          Build tool texts           leaf   src/contracts/invention/inventionBuildToolTexts.ts   CHANGED
1.1.1.1.1.2.1.2.2            Extra texts                split  no glue; both children's tests together   NEW (v3)
1.1.1.1.1.2.1.2.2.1          Proposal tool text         leaf   src/contracts/invention/inventionProposalToolText.ts   NEW (split out at 122 lines)
1.1.1.1.1.2.1.2.2.2          Agent tool texts           leaf   src/contracts/invention/inventionAgentToolTexts.ts   NEW (v3)
1.1.1.1.1.2.2                Workflow steps             split  glue: src/application/invention/InventionInspection.ts   CHANGED
1.1.1.1.1.2.2.1              Steps core                 split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.2.1.1            Projection                 split  glue: src/domain/invention/inventionProjection.ts   CHANGED
1.1.1.1.1.2.2.1.1.1          Insights                   split  no glue; both children's tests together   NEW
1.1.1.1.1.2.2.1.1.1.1        Root verdict               leaf   src/domain/invention/inventionVerdict.ts   NEW
1.1.1.1.1.2.2.1.1.1.2        Size advice                leaf   src/domain/invention/inventionSizeAdvice.ts   NEW
1.1.1.1.1.2.2.1.1.2          Listing                    split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.2.1.1.2.1        Progress                   leaf   src/domain/invention/inventionProgress.ts   CHANGED
1.1.1.1.1.2.2.1.1.2.2        Rows                       leaf   src/domain/invention/inventionRows.ts
1.1.1.1.1.2.2.1.2            Build verification         split  glue: src/application/invention/InventionBuildWorkflow.ts   CHANGED
1.1.1.1.1.2.2.1.2.1          Change detection           leaf   src/application/invention/InventionBuildChanges.ts   CHANGED
1.1.1.1.1.2.2.1.2.2          Outcome                    split  no glue; both children's tests together   NEW level
1.1.1.1.1.2.2.1.2.2.1        Build checks               leaf   src/application/invention/InventionBuildChecks.ts   NEW
1.1.1.1.1.2.2.1.2.2.2        Verdict                    leaf   src/application/invention/InventionBuildVerdict.ts
1.1.1.1.1.2.2.2              Views                      split  no glue; both children's tests together   NEW
1.1.1.1.1.2.2.2.1            Overviews                  split  no glue; both children's tests together   NEW (v3)
1.1.1.1.1.2.2.2.1.1          Diagram                    leaf   src/domain/invention/inventionDiagram.ts   NEW
1.1.1.1.1.2.2.2.1.2          Report                     leaf   src/domain/invention/inventionReport.ts   NEW (v3 W10)
1.1.1.1.1.2.2.2.2            Brief                      split  glue: src/domain/invention/inventionBrief.ts   NEW
1.1.1.1.1.2.2.2.2.1          Brief sections             leaf   src/domain/invention/inventionBriefSections.ts   NEW
1.1.1.1.1.2.2.2.2.2          Brief rules                leaf   src/domain/invention/inventionBriefRules.ts   NEW
1.1.1.1.2                    Analysis domain            split  no glue; both children's tests together   CHANGED (v3: proposals and probe helpers)
1.1.1.1.2.1                  Proposals                  split  no glue; both children's tests together   NEW (v3)
1.1.1.1.2.1.1                Proposal shape             split  glue: src/domain/invention/inventionProposal.ts   NEW
1.1.1.1.2.1.1.1              Directory trie             leaf   src/domain/invention/inventionSourceTrie.ts   NEW
1.1.1.1.2.1.1.2              Binary layout              leaf   src/domain/invention/inventionProposalLayout.ts   NEW
1.1.1.1.2.1.2                Proposal build             split  no glue; both children's tests together   NEW (v3)
1.1.1.1.2.1.2.1              Proposal apply             leaf   src/domain/invention/inventionProposalApply.ts   NEW
1.1.1.1.2.1.2.2              Dependency proposal        split  no glue; both children's tests together   NEW (v3 W2)
1.1.1.1.2.1.2.2.1            Dependency graph           leaf   src/domain/invention/inventionDependencyGraph.ts   NEW (v3 W2)
1.1.1.1.2.1.2.2.2            Dependency layout          leaf   src/domain/invention/inventionDependencyLayout.ts   NEW (v3 W2)
1.1.1.1.2.2                  Probe domain               split  no glue; both children's tests together   NEW (v3)
1.1.1.1.2.2.1                Languages                  split  no glue; both children's tests together   NEW (v3 W8)
1.1.1.1.2.2.1.1              Language imports           leaf   src/domain/invention/inventionLanguageImports.ts   NEW (v3 W8)
1.1.1.1.2.2.1.2              Language interface         leaf   src/domain/invention/inventionLanguageInterface.ts   NEW (v3 W5 W8)
1.1.1.1.2.2.2                Drafts and mutants         split  no glue; both children's tests together   NEW (v3)
1.1.1.1.2.2.2.1              Evidence draft             leaf   src/domain/invention/inventionEvidenceDraft.ts   NEW (v3 W1)
1.1.1.1.2.2.2.2              Mutants                    leaf   src/domain/invention/inventionMutants.ts   NEW (v3 W6)
1.1.1.2                      Service workflows          split  no glue; both children's tests together
1.1.1.2.1                    Commit layer               split  no glue; both children's tests together   NEW level
1.1.1.2.1.1                  Commit core                split  no glue; both children's tests together   NEW level (Ledger commits reached 171 lines)
1.1.1.2.1.1.1                Event entries              leaf   src/application/invention/InventionEventEntries.ts   NEW
1.1.1.2.1.1.2                Ledger commits             leaf   src/application/invention/InventionLedgerCommits.ts   CHANGED
1.1.1.2.1.2                  Start commit               leaf   src/application/invention/InventionStartCommit.ts   NEW
1.1.1.2.2                    Actions                    split  no glue; both children's tests together   NEW (v3)
1.1.1.2.2.1                  Action layer               split  no glue; both children's tests together   NEW level
1.1.1.2.2.1.1                Build actions              split  no glue; both children's tests together   NEW level (Build submission reached 136 lines)
1.1.1.2.2.1.1.1              Build submission           leaf   src/application/invention/InventionBuildSubmission.ts   CHANGED
1.1.1.2.2.1.1.2              Inspect workflow           leaf   src/application/invention/InventionInspectWorkflow.ts   NEW
1.1.1.2.2.1.2                Intake                     split  no glue; both children's tests together   NEW
1.1.1.2.2.1.2.1              Evidence check             leaf   src/application/invention/InventionEvidenceCheck.ts   NEW
1.1.1.2.2.1.2.2              Proposal workflow          leaf   src/application/invention/InventionProposalWorkflow.ts   NEW
1.1.1.2.2.2                  Agent workflows            split  no glue; both children's tests together   NEW (v3)
1.1.1.2.2.2.1                Knowledge and claims       split  no glue; both children's tests together   NEW (v3)
1.1.1.2.2.2.1.1              Gather workflow            leaf   src/application/invention/InventionGatherWorkflow.ts   NEW (v3 W1)
1.1.1.2.2.2.1.2              Claim workflow             leaf   src/application/invention/InventionClaimWorkflow.ts   NEW (v3 W4)
1.1.1.2.2.2.2                Catalog workflow           leaf   src/application/invention/InventionCatalogWorkflow.ts   NEW (v3 W9)
1.1.2                        Local adapters             split  no glue; both children's tests together
1.1.2.1                      Store adapters             split  no glue; both children's tests together   NEW level
1.1.2.1.1                    Ledger file                leaf   src/invention/InventionLedgerFile.ts
1.1.2.1.2                    Store extras               split  no glue; both children's tests together   NEW
1.1.2.1.2.1                  Ledger lock                leaf   src/invention/InventionLedgerLock.ts   NEW
1.1.2.1.2.2                  Logs and shared files      split  no glue; both children's tests together   NEW (v3)
1.1.2.1.2.2.1                Event log                  leaf   src/invention/InventionEventLog.ts   NEW
1.1.2.1.2.2.2                Shared files               split  no glue; both children's tests together   NEW (v3)
1.1.2.1.2.2.2.1              Claims file                leaf   src/invention/InventionClaimsFile.ts   NEW (v3 W4)
1.1.2.1.2.2.2.2              Catalog file               leaf   src/invention/InventionCatalogFile.ts   NEW (v3 W9)
1.1.2.2                      Probe adapters             split  no glue; both children's tests together   NEW level
1.1.2.2.1                    Build probe                split  no glue; both children's tests together
1.1.2.2.1.1                  Build files                leaf   src/invention/InventionBuildFiles.ts
1.1.2.2.1.2                  Test command               leaf   src/invention/InventionTestCommand.ts
1.1.2.2.2                    Probe extras               split  no glue; both children's tests together   NEW
1.1.2.2.2.1                  Code scans                 split  no glue; both children's tests together   NEW
1.1.2.2.2.1.1                Import scan                leaf   src/invention/InventionImportScan.ts   NEW
1.1.2.2.2.1.2                Source and interface       split  no glue; both children's tests together   NEW (v3)
1.1.2.2.2.1.2.1              Source scan                leaf   src/invention/InventionSourceScan.ts   NEW
1.1.2.2.2.1.2.2              Interface digest           leaf   src/invention/InventionInterfaceDigest.ts   NEW (v3 W5)
1.1.2.2.2.2                  Checkers                   split  no glue; both children's tests together   NEW
1.1.2.2.2.2.1                Staged checks              split  no glue; both children's tests together   NEW (v3)
1.1.2.2.2.2.1.1              File staging               leaf   src/invention/InventionFileStage.ts   NEW (v3 W6)
1.1.2.2.2.2.1.2              Test checks                split  no glue; both children's tests together   NEW (v3)
1.1.2.2.2.2.1.2.1            Red check                  leaf   src/invention/InventionRedCheck.ts   NEW
1.1.2.2.2.2.1.2.2            Mutation check             leaf   src/invention/InventionMutationCheck.ts   NEW (v3 W6)
1.1.2.2.2.2.2                Repository and evidence    split  no glue; both children's tests together   NEW (v3)
1.1.2.2.2.2.2.1              Git diff                   leaf   src/invention/InventionGitDiff.ts   NEW
1.1.2.2.2.2.2.2              Evidence bridge            leaf   src/composition/inventionEvidence.ts   NEW (v3 W1)
1.2                          Surfaces                   split  no glue; both children's tests together
1.2.1                        MCP registration           leaf   src/server/registerInventionTools.ts   CHANGED
1.2.2                        CLI and guidance           split  no glue; both children's tests together
1.2.2.1                      CLI                        split  no glue; both children's tests together   NEW (v3)
1.2.2.1.1                    CLI commands               leaf   src/cli/inventionCommands.ts   CHANGED
1.2.2.1.2                    Agent commands             leaf   src/cli/inventionAgentCommands.ts   NEW (v3)
1.2.2.2                      Agent guidance             split  no glue files; the conformance test joins its children
1.2.2.2.1                    Skill docs                 split  no glue; both children's tests together   NEW level
1.2.2.2.1.1                  Skill reference            leaf   .agents/skills/reverse-engineer-anything/references/invent-anything.md   CHANGED
1.2.2.2.1.2                  Build loop                 leaf   .agents/skills/reverse-engineer-anything/references/invent-anything-build-loop.md   NEW
1.2.2.2.2                    User guide                 leaf   docs/guides/invention/invent-anything.md   CHANGED
```

## Acceptance

1. Add the v3 files to the [v2 product tree](../invent-anything-v2/plan.md#tree) as nodes, keeping it binary and in build order. The replay's dry run (`--print`) checks the order against real imports.
2. Replay the whole tree through the built CLI, with `require_red` where a node's own tests exercise its files and `require_mutation` on the v3 leaves. The root must reach `complete`, `modified_nodes` must be empty, and the event log must replay to the ledger.
3. Run the repo gates, then commit and push to `main`.
