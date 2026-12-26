# IA v3: knowledge from the target, structure from dependencies, many builders

[IA v2](../invent-anything-v2/spec.md) checks every build without a human in the loop. Replaying IA's own v2 tree (109 nodes) through its CLI showed where a person still did the hard parts by hand:

- The replay script, not IA, filled in each node's knowledge from the plan.
- A tree-order defect (Results imported the Root verdict type) was caught by the script, not by IA.
- Waves of builders were chosen by hand.
- One change to Model forced 78 rebuilds.
- Test strength beyond the red check was judged by hand.

v3 moves each of these into IA. Each requirement below names the failure it answers.

## Requirements

### Tier 1: closing the gaps against the method

- W1. **Gather knowledge from a target.** `gather_invention_knowledge` takes a node and either a `target` path (an application, package, binary or archive) or an exported REA `evidence_bundle`.
  - With a target, IA runs REA's `inspect_artifact` on it and seals the resulting Evidence into `.ia/evidence/<node>.json`.
  - From the bundle's records, it drafts what the node is, what it does and how it works. Every draft cites `evidence_id`s with each record's confidence as its basis, and the result lists the gaps the evidence does not answer, together with REA's suggested next probes.
  - With `apply: true`, it records the draft as the node's knowledge through the normal evidence check.
  - Answers: the replay script wrote all knowledge by hand.
- W2. **Dependency-aware proposals.** `propose_invention_tree` gains `strategy: "dependency"`, the new default (`"directory"` keeps v2 behavior). IA reads the import graph of the scanned files in TypeScript/JavaScript, Python, Go and Rust, collapses import cycles into single units and orders the units dependencies-first. It then bisects that order recursively, choosing each cut to balance size and minimize crossing imports. Every dependency points from a later half to an earlier one, so the proposed tree is always in build order and each leaf's `depends_on` is filled in. Answers: v2 proposals balanced line counts across folders and ignored imports.
- W3. **Tree order caught by IA.** A buildable decision may declare its planned `files`. The import audit knows planned owners as well as built ones. An import of a file planned for a node built later is refused with `tree_order`, and an import of a non-upstream node's file with `undeclared_dependency`. A new decision kind `swap` exchanges two subtrees, neither containing the other: node ids are renumbered, every `depends_on` is rewritten, builds are kept, and the swap is refused if any dependency would then point forward. Answers: the Results/Root verdict defect passed IA because the imported file had no built owner yet.
- W4. **Waves and claims for parallel builders.**
  - `inspect_invention` with `view: "waves"` returns the whole remaining build schedule. Each wave is the set of nodes that can be built at the same time once the earlier waves are done.
  - `claim_invention_node` gives an agent a timed lease on a ready node, either a named one or the next free one, and returns that node's brief.
  - `submit_invention_build` refuses a node claimed by a different agent (`claimed_elsewhere`) and releases the claim when the build passes. `release: true` gives a claim back. Expired claims count as free.
  - Any number of agents can therefore build one tree at once.
  - Answers: waves of three builders were picked by hand.

### Tier 2: cost and trust

- W5. **Interface early cutoff.** Each passing build records a digest of its files' public interface: exported declarations in TS/JS, public top-level names in Python, exported names in Go, `pub` items in Rust, and the whole content for anything else.
  - A rebuild with an unchanged digest keeps the node's interface id.
  - A `depends_on` dependent is stale only when that interface id changes.
  - A parent split is still stale whenever a child is rebuilt, because its glue test is the integration check.
  - Answers: one Model change forced 78 rebuilds.
- W6. **Mutation check.** `require_mutation: { min_score, max_mutants }` makes small, deterministic mutations to the node's implementation files, one at a time:
  - flipped comparisons and equalities;
  - swapped `&&` and `||` (or `and` and `or`);
  - flipped booleans;
  - integer literals plus one.

  The tests run once per mutant. A score below `min_score` (default 0.6) is refused with `tests_weak` and lists the surviving mutants. The originals are always restored, through the same crash-safe staging as the red check. The build records `mutation: { mutants, killed }`. Answers: mutation strength was checked by hand.

- W7. **Spill allowance** (the user's rule). 120 non-blank lines stays the target that decisions estimate against (`estimated_loc` 1–120). A built node may spill past it up to twice the target (240 lines), and such a build is accepted and reported as `spilled`. Only a build over 240 lines is refused with `loc_limit`. Answers: four nodes at 122–183 lines had to be split after they were written although they were sound units.

### Tier 3: reach

- W8. **More languages.** The import audit, the dependency proposal and the interface digest understand TypeScript/JavaScript, Python, Go and Rust:
  - Python: relative and absolute module imports resolved to `.py` files or packages.
  - Go: imports under the workspace's `go.mod` module path resolved to package directories.
  - Rust: `mod` and `use crate::`, `super::` and `self::` paths resolved to `.rs` files.
- W9. **Cross-invention catalog.** `publish_invention_to_catalog` appends one entry per complete buildable leaf to a catalog file the caller names. Each entry records the leaf's title, goal, interface, files with digests, test command and workspace. `search_invention_catalog` ranks entries for a query by title, interface and goal. A decision's `prior_art` can then cite `catalog:<entry_id>`.
- W10. **Report.** `inspect_invention` with `view: "report"` returns one Markdown document:
  - the verdict and progress;
  - the tree with status, size, spill and mutation score;
  - constraints;
  - knowledge sources by basis, with the evidence-backed share;
  - a history summary.

## Non-goals

- IA stays model-free. Drafted knowledge is a structured digest of evidence, not prose written by a model.
- Gathering runs `inspect_artifact` only. Deeper probes stay with the agent, guided by the reported next probes.
- Claims coordinate cooperating agents. They are not a security boundary.
- C and C++ are not covered in v3 (the user's decision). The source scan still counts their files, and the mutation operators work on them, but the import audit, dependency proposal and interface digest skip them.
- Mutation operators are textual and language-agnostic. A mutant that does not compile simply counts as killed.

## Acceptance

- Every v3 leaf is built by builder agents (at most three at once) against [plan.md](plan.md), with colocated tests.
- IA replays its whole product tree (the v2 tree plus the v3 nodes) through the built CLI with `require_red` on every node whose own tests exercise its files, and `require_mutation` on the v3 leaves. The root reaches `complete`, and the event log replays to the ledger exactly.
- The boundary tests cover:
  - gathering from a real artifact;
  - a real mutation check;
  - interface cutoff keeping a dependent complete;
  - two CLI processes claiming different nodes;
  - a dependency proposal over a mixed TS and Python tree;
  - the report view.
- The repo gates pass: `test:fast`, the focused boundary tests, `check:fast`, oxfmt, knip, `lint:typed`, `docs:check`, test discovery, module boundaries and architecture guards.
