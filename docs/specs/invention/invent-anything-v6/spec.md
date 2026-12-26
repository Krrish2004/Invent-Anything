# IA v6: zero-setup adoption, guarded logs, review and reach

v5 adopted IA's own code in one call, but some setup still needed a person:

- An existing tree with a split root.
- A hand-written `.ia/config.json`.
- 79 separate `decide` calls inside a 64-line script to switch glue-free splits.

v5's worst bug, an already-logged command whose meaning changed, was caught only by a 30-minute acceptance run. v6 removes the setup, guards the log, and adds review and reach.

## Requirements

### Tier 1: zero setup

- Z1. **Adopt from nothing.** When the workspace has no invention, `adopt_invention` bootstraps one:
  1. It starts an invention (named by `name`, else the workspace directory's name).
  2. It lays the given files out with the dependency layout, as one tree in build order.
  3. It drafts each leaf's knowledge and decision from source. Every split is `integration: "none"`.
  4. It builds until complete.

  `files` accepts up to 512 paths. An existing invention is extended as in v5.

- Z2. **Runner detection.** `configure_invention` writes `.ia/config.json`.
  - With `detect: true`, IA infers the runner from the workspace:
    - a `package.json` whose dev dependencies include vitest gives `npx vitest run`, and jest gives `npx jest`;
    - otherwise a `test` script gives `npm test --`;
    - `pyproject.toml`, `pytest.ini` or `setup.cfg` gives `python -m pytest`;
    - `go.mod` gives `go test`;
    - `Cargo.toml` gives `cargo test`.
  - An explicit `test_runner` wins over detection.
  - `apply: false` previews the config and its reasons.
  - Adopt runs detection itself when no config exists.
- Z3. **Tidy.** `tidy_invention_tree` finds every split with no glue file (no build files, no integration setting) and switches it to `integration: "none"` in one logged batch. `apply: false` previews the list.
- Z4. **Golden logs.** Small event logs as test fixtures replay to fixed expected ledgers in the normal test suite:
  - every command kind;
  - optional fields both present and absent, as older versions wrote them (for example an insert without `integration`).

  Any change to what a logged command means then fails a test in seconds.

### Tier 2: review and the inner loop

- Z5. **Impact.** `inspect_invention` with `view: "impact"` and `since` (a git ref) lists:
  - the files changed since the ref, including uncommitted and untracked files;
  - `changed`, the nodes owning them;
  - `rebuild`, the ancestors with integration tests;
  - `rebuild_if_interface_changes`, the `depends_on` dependents, which the interface cutoff may spare.
- Z6. **Watch.** The CLI command `watch-invention <workspace>` watches the workspace and debounces changes. It then runs `reverify_invention` and prints one status line per run, until interrupted. It ignores `.ia`, `node_modules`, `dist`, `.git` and the ledger's own writes.

### Tier 3: reach

- Z7. **HTML explorer.** `inspect_invention` with `view: "html"` returns one self-contained HTML page, with no network, no scripts loaded from elsewhere, and everything escaped. It shows the tree as collapsible nodes, each with its status colour, knowledge, decision, files, tests, build size, spill and mutation score, plus the verdict and progress.
- Z8. **Compose inventions.** A buildable decision may `mount` a finished node of another invention: `{ workspace, node_id, digest }`.
  - `digest` is the subtree digest: a sha256 over the sorted build file digests of that node's subtree. `inspect_invention` with `view: "digest"` and `node_id` reports it.
  - On submit, IA reads the other ledger. It requires the node to be complete, its subtree digest to equal the pinned digest, and the files on disk there to match. Otherwise it refuses with `mount_drift`.
  - The build records `mounted_from`.

## Non-goals

- IA stays model-free. C and C++ stay out of scope.
- Watch mode is a CLI loop, not an MCP tool.
- Detection only proposes a runner, which the caller may override.

## Acceptance

- IA adopts itself from nothing. With no ledger, one `adopt_invention` call bootstraps the tree from IA's own source files and builds it to complete, with `concurrency`. `verify_invention` reports ok, with JUnit.
- `configure_invention` with `detect` previews a runner for this repo.
- `tidy_invention_tree` switches the 79 glue-free splits of the archived v4 ledger in one call.
- The impact and HTML views run on the new tree.
- The golden logs pass in the suite.
- The repo gates pass.
