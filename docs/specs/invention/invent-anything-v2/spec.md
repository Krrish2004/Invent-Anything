# IA v2: trustworthy, autonomous, evidence-backed and adaptable

[IA v1](../invent-anything/spec.md) holds a decomposition tree, measures files and runs each node's tests. Building IA with its own method showed where it still depended on a careful human. v2 automates those checks, closes the build loop, ties knowledge to REA evidence and lets the tree change shape without discarding finished work. Every item below answers a failure recorded in the [v1 lessons](../invent-anything/plan.md#lessons-from-building).

## Requirements

### Tier 1: verification without a human in the loop

- V1. **Import audit.** On `submit_invention_build`, IA reads the relative imports of the submitted JavaScript and TypeScript files. A build that imports a file owned by a node outside its upstream set is refused with `undeclared_dependency`, which names the file, the import and the owning node.
- V2. **Red check.** With `require_red: true`, IA replaces the node's implementation files with empty stubs, runs the test command and requires it to fail before it runs the real build. Tests that pass without the implementation are refused with `tests_not_red`. The originals are restored afterwards, and an interrupted check is restored on the next IA call.
- V3. **Safe parallel writes.** A cross-process lock serializes every read-modify-write of one ledger. A changing request may carry `expected_revision`, and a stale one is refused with `stale_revision`.

### Tier 2: an autonomous build loop

- V4. **Builder brief.** `inspect_invention` with `view: "brief"` returns a self-contained Markdown contract for one node. It covers the node's goal and knowledge, its decision, its parent's glue, its upstream nodes with their files, the files it must not touch, the size and test rules, and the exact submit request.
- V5. **Build loop guidance.** The skill and the guided workflow describe the loop: take `ready_to_build`, brief each node, build in parallel, submit with `require_red`, and repeat until complete. IA itself stays model-free.

### Tier 3: reverse engineering for real

- V6. **Evidence-backed knowledge.** A source may cite an REA `evidence_id`. If any source does, the request names an exported REA evidence bundle, and IA refuses an id that the bundle does not contain.
- V7. **Proposal from a source tree.** `propose_invention_tree` scans a directory, such as sources that REA extracted or recovered, and proposes a binary decomposition from its real structure. With `apply: true` on a fresh invention, IA records that proposal as knowledge and decisions.

### Tier 4: an adaptable tree

- V8. **Regroup.** `decide_invention_node` with `kind: "regroup"` inserts a level under a split node. Its two children move under a new split child, and a new second child is created. Every moved node keeps its build, and every `depends_on` that referenced a moved node is rewritten.
- V9. **Brownfield measurement.** `start_invention` records the workspace's git commit. `submit_invention_build` accepts `edited_files`, existing files whose size is measured as the non-blank lines added since that commit rather than the whole file.
- V10. **Calibrated estimates.** IA compares measured with estimated lines over completed leaves and reports `progress.estimate_ratio`. A result about a not-yet-built buildable node carries `advice` when the calibrated estimate exceeds 90 lines.
- V11. **Event log.** Every accepted command is appended to `.ia/events.jsonl`, and replaying the log reproduces the ledger exactly. `inspect_invention` with `view: "history"` lists the latest events.

### Smaller additions

- V12. **Verdict.** Every result carries `verdict`, which is one of: `open` while decomposing, `buildable_now`, `bounded` (naming each blocking constraint), or `complete`. It also reports the estimated lines still to build.
- V13. **Diagram.** `inspect_invention` with `view: "diagram"` returns the tree as a Mermaid flowchart.
- V14. **Prior art.** A `buildable` decision may record `prior_art`: the packages or code considered for reuse and why they were or were not used.

### Constraints recurse (added by the user)

- V15. **A constraint is a new root.** A `blocked` node names a contingent constraint, and the method does not stop there. IA's next action treats the constraint as a goal in its own right: reopen the node and decompose the constraint toward lifting it, exactly as the root is decomposed. Only a new terminal kind, `invariant`, ends a branch. It names the law that forbids the goal (`law`) and the best result achievable under it (`best_achievable`). The verdict is `bounded` only by invariants, so an invention with an open `blocked` node stays `open`.

- V16. **The three questions.** Given a name, the method asks what the thing is, what it does, and how it works or will be built. Knowledge records all three: `how_it_works` joins `what_it_is` and `what_it_does` as an optional field. The record-knowledge request, the regroup request, the brief, the tool texts and the guidance all ask for it.

## Compatibility

v1 ledgers keep loading. Every new stored field is optional. Every new store or probe method is optional on its port, so v1 fixtures stay valid, and the production composition provides all of them, which the boundary tests verify.

## Non-goals

Import audit beyond JavaScript and TypeScript, a sandbox for the test command, network package search for prior art, and moving nodes between unrelated subtrees.

## Acceptance

The whole IA tree, v1 plus v2 nodes, is replayed through the built CLI. Every node with implementation files is built with `require_red: true`, the import audit is active on every build, and the root reaches `complete`. The event log then replays to a ledger identical to the one on disk.
