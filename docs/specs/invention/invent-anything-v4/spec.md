# IA v4: a tree that grows, heals and proves itself

Building v3 still needed hand work at four points, each answered by a Tier 1 requirement below:

- I placed v3's 22 new files into the product tree by hand, with 14 insertion points.
- I wrote the rebuild loop myself and got its order wrong twice. IA's own guards caught it (`upstream_changed`, then `upstream_incomplete`).
- The replay copied every node's knowledge from the plan text.
- Builders couldn't run red or mutation checks in parallel, because both checks change files in place.

The mutation survey and the strengthening briefs were scripted by hand, and the only full proof was a 30-minute replay. Tier 2 answers those.

## Requirements

### Tier 1: no hand work left in the method

- X1. **Extend a tree.** `extend_invention_tree` takes new workspace files and places each one into the existing tree from the import graph:
  - Each file goes right after the latest node it imports from, or right before the earliest node that imports it.
  - A new split is inserted there so the tree stays binary.
  - Every dependency still points backwards in build order. Builds and `depends_on` are kept and renumbered.
  - Without `apply` the result previews the placements. With `apply` each insertion is logged as an `insert` command, so event replay reproduces it.
  - A file that cannot be placed in build order is refused with `tree_order`, naming the conflict.
- X2. **Stale nodes and self-reverification.**
  - **Stale status.** When IA verifies files (inspect with `verify_files`, reverify or verify), a built node whose files changed is `stale`. A stale node counts as not complete, so its dependents wait. It is listed with `ready_to_build` once its own upstream is complete, and its next action is `rebuild`.
  - **`reverify_invention`.** It re-runs the recorded builds of stale nodes one at a time, always taking the earliest node in build order among the stale and the ready-with-a-recorded-build. Every unfinished upstream comes earlier in post-order, so that pick is always buildable. It stops when nothing is left, a build fails or `limit` is reached.
- X3. **Gather from source.** `gather_invention_knowledge` accepts `source`, a file or folder inside the workspace, as a third alternative to `target` and `evidence_bundle`. IA reads the source:
  - **What it is:** from the file's leading doc comment, or the files' purpose when there is none.
  - **What it does:** from the exported API with each export's doc comment, in TS/JS, Python, Go and Rust.
  - **How it works:** from its internal imports and the upstream nodes that own them.

  Sources cite the files (`observed`). `apply` records the draft as the node's knowledge.

- X4. **Isolated verification.** `submit_invention_build` and `survey_invention_tests` accept `isolate: true`:
  - The red check and the mutation check run in a temporary copy of the workspace instead of in place.
  - The copy holds the tracked and unignored files, with `node_modules` linked and copy-on-write where the filesystem supports it.
  - Parallel builders can then verify at the same time. The real test run stays in the workspace.

### Tier 2: trust at scale

- X5. **Mutation survey.** `survey_invention_tests` runs the mutation check on every built leaf, or on the named nodes, using each node's recorded files and test command. For each node it returns the score and the survivors with their source lines. For each weak node it adds a Markdown brief listing every surviving mutant, its line, and the kind of test that would catch it:
  - a boundary for integer changes;
  - one operand true and one false for `&&`/`||`;
  - both branches for flipped comparisons;
  - what a flipped boolean controls.
- X6. **Fast verification.** `verify_invention` runs no tests. It checks that every built file still matches its digest, and that the event log replays to the ledger exactly (no event log is not a problem). It returns `verification: { ok, problems }` with the verdict and progress beside it. A missing ledger is the usual refusal. The CLI command exits non-zero when not ok, so CI can gate on it in seconds.

### Tier 3: reach

- X7. **Reuse by digest.** A buildable decision may declare `reuses: { catalog, entry_id }`. On submit IA reads that catalog entry and requires the node's files to carry the entry's digests, so the reused copy is unmodified. Otherwise it refuses with `catalog_drift`. The build records `reused_from`, and tests still run.
- X8. **Calibrated estimates.** Progress reports `estimate_ratios` by language and by area (the file's directory) over completed leaves. Size advice for an unbuilt leaf uses the matching ratio, from its planned files' language and area, falling back to the global ratio. It warns when the calibrated estimate passes the 120-line target and again past the 240-line spill limit.

## Non-goals

- IA stays model-free. Drafts are structured digests of code or evidence.
- C and C++ stay out of scope (the user's decision).
- A sandbox is a copy for verification, not a security boundary.

## Acceptance

IA grows its own tree:

1. Starting from the v3 ledger (the whole product, complete), `extend_invention_tree` places every new v4 file.
2. `gather_invention_knowledge` with `source` drafts each new node's knowledge.
3. Each new node is decided buildable and built with `require_red`. The v4 leaves are built with `require_mutation` and `isolate`.
4. `reverify_invention` rebuilds every v3 node that v4 changed.
5. `verify_invention` reports `ok`, and the root is `complete`.
6. The repo gates pass.
