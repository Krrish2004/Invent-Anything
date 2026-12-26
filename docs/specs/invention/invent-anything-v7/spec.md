# IA v7: trust at scale, fast rounds, IA drives the builders

v6 acceptance needed four runs. Each found a bug that only shows at about 130 files, and each one appeared only after `apply` had started writing:

- a chained layout;
- goals over 4000 characters;
- dependency caps;
- a ledger written invalid;
- one refusal stopping every build.

The preview caught none of them. Every leaf also started its own test process, so a full self-adoption spends most of its time starting vitest. And the builders are still launched by hand: IA writes the briefs, but a person (or the planner) has to start each agent.

v7 makes the preview tell the truth, puts scale into the normal test suite, batches the test runs, and lets IA dispatch builders itself.

## Requirements

### Tier 0: reuse before build (existing packages are leaves)

- D1. **Existing-software leaves.** Any open-source software that already does a node's job is a leaf: a library, a whole project, a system package, a command-line tool or a container image.
  - A `buildable` decision gains `existing: { source, license? }` (`.exactOptional()`; a new optional field, so no logged command changes meaning), where `source` is one of:
    - `package`: `{ ecosystem: "npm" | "pypi" | "crates" | "go" | "maven" | "apt" | "dnf", name, version }`, pinned in the workspace's manifest or lockfile (`package-lock.json`, `poetry.lock`/`requirements.txt`, `Cargo.lock`, `go.sum`, `pom.xml`), or installed (`dpkg -s`, `rpm -q`) for system packages;
    - `git`: `{ url, rev: 40-hex commit, path? }`, for a whole project such as the Linux kernel, systemd or coreutils, pinned by a vendored checkout or submodule at `path` whose HEAD is `rev`;
    - `tool`: `{ name, version_command: string[], version }`, for a binary on PATH such as `qemu-system-x86_64` or `gcc`, pinned by running the version command (no shell) and matching;
    - `image`: `{ ref, digest: sha256 }`, for an OCI container image, pinned by its local digest when a container runtime is present.
  - It needs no build and no tests: you don't verify 1+1=2. It is only checked to be present and pinned.
  - The pin's digest (the lock entry, commit, version output or image digest) is recorded, so a version change makes exactly its dependents stale and reverify rebuilds them.
  - A missing or different pin gives a new rule, `existing_missing`.
  - IA's own built leaves become the glue between existing parts: configuration, adapters, installers and integration tests.
  - Old logs are unaffected (a new kind, nothing renamed).
  - REA's own analysis can still gather knowledge about an existing leaf (`gather` with `target` on its binary), so the tree records what it is and does even when it is not rebuilt.
- D2. **Prior art first.** Before a node is split, IA lists existing software that may already do its job.
  - Sources: the workspace's declared dependencies, installed system packages and tools on PATH (no network), and, only when the user enables a registry in `.ia/config.json` (`registries: ["npm", "pypi", "crates", "github"]`), that registry's public search, with the node's title as the query.
  - Matches appear in the node's next action and brief as "use existing X?" options.
  - Adopt records each external import as an `existing` package leaf, with `depends_on` edges from the files that import it. Upgrading zod then marks exactly its users stale.
  - The report and the HTML view gain a bill of materials: every existing leaf with its source, version or commit, and license.

### Tier 1: trust at scale

- A1. **Faithful dry run.** The previews of `adopt_invention`, `extend_invention_tree`, `propose_invention` (apply false) and `tidy_invention_tree` apply every command they would commit to an in-memory ledger.
  - They validate the result with the ledger schema and the soundness checks, and resolve each new leaf's tests.
  - They return `would_refuse: [{ node_id, reason }]`, holding the exact refusal each node would meet on apply (schema, rule, no tests, oversized, too many dependencies).
  - An apply after a clean preview of the same input fails only on what changed in between.
- A2. **Scale suite.** A seeded generator makes synthetic workspaces in memory:
  - N files, with a dependency graph that has hubs and a composition root importing many files;
  - sizes up to 300 lines;
  - some files without tests.

  Bootstrap adopt runs over fake probes at 50, 200 and 512 files. It asserts:
  - every commit validates;
  - depth stays within the cap;
  - each file is in exactly one leaf;
  - every oversized or untested file gets a note;
  - replaying the events gives the ledger.

  Each size runs in seconds in the normal suite.

- A3. **Replay fuzz.** Seeded random sequences of valid commands of every kind (the generator picks only legal next commands) replay to the ledger they produced, through the event schema and back.

### Tier 2: fast rounds

- B1. **Batched test runs.** When the runner config names a report format (`report: "vitest-json" | "junit"`), a reverify round runs one test command for all its leaves' test files. It reads each test file's outcome from the report and decides each leaf by its own tests.
  - The recorded build keeps the leaf's own resolved command, so a rebuild alone reproduces it.
  - It also gains `batched: true` (`.exactOptional()`).
  - A missing or unreadable report falls back to one command per leaf.
- B2. **Ledger read cache.** A read of an unchanged ledger file (same size, mtime and revision) reuses the parsed and validated ledger. Commands report `elapsed_ms` in the CLI's `--verbose` output, and a 1000-node ledger command stays under a budget test.

### Tier 3: IA drives the builders

- C1. **Builder dispatch.** `dispatch_invention` (MCP) and `dispatch-invention` (CLI) build every ready leaf with a builder command the user configured:
  - The config is `builder: { command: string[], concurrency 1–3, timeout_ms, attempts 1–3 }` in `.ia/config.json`.
  - For each leaf, IA:
    1. claims it;
    2. writes its brief to `.ia/briefs/<id>.md`;
    3. runs the command with the brief path appended (no shell);
    4. submits the build with the resolved tests;
    5. on a failure or refusal, appends the reason to the brief and runs again, up to `attempts`.
  - Claims are released at the end.
  - The result lists `dispatched: [{ node_id, attempts, passed, reason? }]`.
  - `apply: false` previews the leaves and the commands.
  - Without a builder config the tool refuses.
- C2. **Test-first briefs.** A leaf with no discovered tests gets a brief asking for its colocated test first, from the decision's interface and test plan. Dispatch submits it with `require_red`.
- C3. **Dependency compression.** A leaf that would depend on more than 64 nodes instead depends on the largest subtrees all of whose leaves it imports (a split's stamp derives from its children). The layout uses this before it leaves a leaf undecided.

## Acceptance

- IA adopts its own files from nothing with `concurrency` and batched runs, in under half of v6's time. The preview first reports `would_refuse: []`.
- `dispatch-invention` builds a small synthetic invention end to end with a fake builder command that writes the planned file and its test.
- The scale suite and the replay fuzz pass in the normal suite.
- The repo gates pass.
