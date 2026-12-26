# IA v10: invent at scale, within a budget

v9 made `rea invent` plan and build from a name with real claude planners and builders. The real runs showed what stands between that and larger inventions:

- Planning is one node at a time. Three nodes took about 90 seconds; a tree of hundreds would take hours before the first leaf is built.
- Nothing tracks what a run spends. A planner or builder run costs money, and a long `invent` has no budget to stop at.
- A failed attempt leaves its files behind. The Python `wc.py` and `test_wc.py` of the first plan stayed in the workspace after the replan chose Node.js, owned by no node.
- An empty workspace has no runner. Each acceptance run needed a hand-written `package.json` so runner detection would find `npm test`.
- A builder wrote the same tests twice (`src/count.test.js` and `test/count.test.js`).
- The glue step counts any rebuild as progress, so a node that rebuilds without completing kept `invent` going until its rounds ran out.

## Requirements

### Scale

- P1. **Parallel planning.** `planner.concurrency` (1 to 3, default 1) plans that many open nodes at once.
  - Nodes are taken from the pre-order frontier: every node that needs knowledge or a decision and whose parent is decided.
  - Siblings are planned independently. Each brief carries the parent's glue and the sibling's title and goal, as in v9; a sibling's decision is not waited for.
  - Ledger commits stay serialized by the workspace queue, so every decision passes the same checks.
  - `plan_invention` returns the nodes in the order they were decided, and progress events count across the workers.

### Budget

- P2. **Spend tracking and a budget.**
  - The claude planner and builder wrappers read `total_cost_usd` and the token usage from claude's JSON envelope. They write them beside the brief (`.ia/briefs/plan-<id>.cost.json`, `.ia/briefs/<node>.cost.json`), and IA reads and removes each file after its run.
  - The builder wrapper switches to `--output-format json`. The attempt log keeps the result text, so logs stay readable.
  - `plan`, `dispatch` and `invent` results carry `spend: { usd, runs, input_tokens, output_tokens }` for the call.
  - `rea invent --max-usd <n>` (and `max_usd` on the request) stops before starting a planner or builder run once the spend has reached the budget, with a limitation that names the spend.

### Cleanliness

- P3. **Clean up failed attempts.**
  - Before each builder attempt, dispatch lists the workspace files (git-aware, honouring ignores). After the attempt, the new files are the ones that did not exist before.
  - When a leaf's last attempt fails, or `invent` reopens a leaf to replan it, IA removes the files its attempts created that no node owns. It never touches a file that existed before the attempt, or one that a node's decision or build lists.
  - The result names each removed file under `removed`, and the attempt log records it.
- P4. **One test file per leaf.** The builder brief names the single test path IA expects and says not to write the tests anywhere else.

### Empty workspaces

- P5. **A runner for an empty workspace.**
  - `rea invent --runner node|python` (and `runner` on the request) writes the smallest project that the matching detection finds when the workspace has none: `package.json` with `"type": "module"` and `"test": "node --test"`, or `pyproject.toml` with a pytest section.
  - Without `--runner`, when nothing is detected and no test runner is configured, `invent` refuses before planning, naming `--runner` and `configure-invention`.

### Discovery

- Grok clients discover tools with one native search capped at 255 results, and REA with IA has 274, so REA's Grok verifier fails. The user does not use Grok and chose to change nothing: every tool stays on by default, and the Grok verifier failure is a known, accepted gate failure.

### Robustness

- R1. **Progress means completion.** The glue step counts only nodes that became complete in this round, not rebuilds of nodes that were already complete or that stay stale.
- R2. **The orphan check in verify.** `verify_invention` lists workspace files under a node's planned directories that no node owns, as warnings (`unowned_files`), without failing verification.

## Acceptance

- `rea invent wc --runner node --workspace <empty dir> --max-usd 5` reaches `complete` with no hand-written files, and reports its spend.
- With `planner.concurrency: 3`, a goal that splits into at least 6 nodes plans faster than with concurrency 1, with the same validation.
- A planned leaf in the wrong language is replanned, and its first attempt's files are gone from the workspace.
- IA still adopts itself from nothing, no slower than v9.
- The repo gates pass.
