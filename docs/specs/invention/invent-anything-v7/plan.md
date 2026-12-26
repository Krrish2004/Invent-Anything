# IA v7 plan

Requirements D1–D2, A1–A3, B1–B2 and C1–C3 are in [spec.md](spec.md). The conventions of the [v3](../invent-anything-v3/plan.md#conventions) through [v6](../invent-anything-v6/plan.md) plans apply:

- the memory budget: never `npx tsc`, only `npm run typecheck`, at most three builders;
- ports use function properties;
- new stored fields are `.exactOptional()`;
- the spill rule: 120 lines is the target, 240 the limit;
- no C or C++.

**Never change what an already-logged command means.** Give it a new optional field instead.

**Every commit is validated before it is written** (v6). A dry run uses the same validation.

New rule: `existing_missing`.

## Domain

### Existing-software leaves (D1)

An existing leaf is a `buildable` decision with `existing`. Status, stamps, waves, claims and briefs stay as they are; only build admission branches.

- **Ledger.**
  - `inventionExistingSourceSchema` is a discriminated union on `kind`:
    - `package { ecosystem: npm|pypi|crates|go|maven|apt|dnf, name (1–214), version (1–128) }`;
    - `git { url (1–1024), rev: /^[0-9a-f]{40}$/, path? (relative) }`;
    - `tool { name, version_command: string[1–16], version }`;
    - `image { ref, digest: /^sha256:[0-9a-f]{64}$/ }`.
  - The buildable decision gains `existing: { source, license?: text(200) }`, `.exactOptional()`.
  - The build gains `pin: { digest: sha256 hex, detail: text(1000) }`, `.exactOptional()`, and the event outcome pick includes `pin`.
- **Decide.** The decide request's buildable input accepts `existing`. An existing decision has no `files`, and `estimated_loc` is 1. Refuse `files` with `existing` (`invalid_decision` or the nearest existing rule).
- **Build admission (pure).**
  - `existingBuildOutcome(source, pin | null, durationMs)` returns a passing outcome when there is a pin: `files []`, `test_files []`, `test_command ["ia-pin", <kind>, <name or url>, <version or rev or digest>]`, `exit_code 0`, `interface_digest` = pin digest (so dependents rebuild only when the pin changes) and `pin`.
  - With no pin it returns the `existing_missing` violation: "<describe source> is not pinned in the workspace: <detail>".
- **Golden log** `v7.jsonl`: an existing decision and its pinned build.

### Dry run, compression (A1 C3)

- `inventionDryRun.ts` (pure) exports `dryRun(ledger, commands)`, which returns `{ ledger, would_refuse: { node_id, reason }[] }`.
  - It applies each command with `applyInventionCommand`. A refused command is recorded with its violation's message and skipped, and the next command is applied to the unchanged ledger.
  - At the end it validates with `inventionLedgerSchema` and `inventionLedgerProblems`, and adds each issue. The node id is the second segment of a `nodes.<id>` issue path, else `"1"`.
- `inventionDependencyLayout.ts` gains a compression step. When a leaf's dependencies exceed `INVENTION_MAX_DEPENDENCIES`, each maximal subtree whose leaves are all dependencies is replaced by its root. The leaf may not lie inside that subtree, so the root precedes it in post-order.
  - Only when the compressed list still exceeds the cap does the leaf stay undecided.
  - Test with a composition root that imports 100 files laid out in two subtrees.

### Batch reports, synthetic workspaces, command fuzz (B1 A2 A3)

- `inventionTestReports.ts` (pure) exports `testFileOutcomes(format, text)`, returning `Map<path, "passed" | "failed">`.
  - `"vitest-json"` and `"jest-json"` read `testResults[].name` and `status`; `"junit"` reads `testsuite file=` or `name=` with `failures`/`errors` counts.
  - Paths are made workspace-relative by the caller.
  - Unreadable input gives an empty map.
- Runner config gains `batch?: { args: string[] (may contain "{report}"), format }`. It also goes into `InventionTestRunner`, the config file schema, the configure request and the result config.
- `tests/fixtures/invention/syntheticWorkspace.ts` exports `syntheticWorkspace(seed, n)`, which returns in-memory fake probes.
  - It produces files with sizes from 5 to 300 lines, imports drawn from a seeded graph with hubs plus one composition root importing 80 files, colocated tests for 90% of files, and a describe/measure/listTests/imports/runTest implementation.
- `tests/fixtures/invention/commandFuzz.ts` exports `fuzzCommands(seed, count)`, which walks a ledger and picks only legal next commands of every kind.

## Application and adapters

### Pins, prior art, adopt externals, bill of materials (D1 D2)

- **Pin port.** The probe gains `pinOf?(workspace, source, operation)`, returning `{ digest, detail } | null`:
  - **npm:** the `package-lock.json` entry `node_modules/<name>` with that `version`; the digest is sha256 of the entry's `version + integrity`.
  - **pypi:** `poetry.lock` `[[package]]` name and version, else `requirements.txt` `name==version`.
  - **crates:** `Cargo.lock` `[[package]]` name and version (digest over the checksum).
  - **go:** `go.sum` `<module> <version>` lines.
  - **maven:** `pom.xml` groupId:artifactId and version.
  - **apt:** `dpkg-query -W -f '${Version}' name`; **dnf:** `rpm -q --qf '%{VERSION}-%{RELEASE}' name`.
  - **git:** `git -C <path> rev-parse HEAD` equal to `rev`.
  - **tool:** run `version_command` (no shell, 10 s timeout) and require the output to contain `version`.
  - **image:** `docker image inspect --format '{{.Id}}' ref` (or podman) equal to `digest`.
  - All of these use execFile with no shell, and a missing file or tool means null with a detail.
- **Submit.** For a decision with `existing`, the build workflow skips files, tests, red and mutation checks, calls `pinOf`, and records `existingBuildOutcome`.
- **Staleness.** `changedBuildNodes` re-checks each pinned build with `pinOf`; a different or missing digest makes the node stale. Reverify re-pins.
- **Prior art.** `gather_invention_knowledge` gains `prior_art: true`, which returns `prior_art: [{ source, provides, why }]` matched from the node's title and goal words:
  - local: declared dependencies (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`), executables on PATH, and installed apt or dnf packages;
  - remote: npm, PyPI, crates.io or GitHub search, only for registries listed in config `registries` (the config schema gains `registries?: ("npm"|"pypi"|"crates"|"github")[]`).
- **Adopt externals.** The probe gains `packageImports?(workspace, files, operation)`, returning file → package names. It covers bare JS/TS specifiers (scoped `@a/b`, minus `node:` and builtins), Python top-level modules that are not local, Go module paths outside the module, and Rust crates from `use` that are not `crate`/`self`/`super`/`std`. Each name maps to its declared version.
  - Bootstrap adopt puts every package in a left subtree "Existing software" (a balanced split over one leaf per package, each an existing decision with its version, pinned by `pinOf`). Source files go in the right subtree.
  - Each importing leaf gains `depends_on` on its packages' leaves (compressed per C3).
- **Bill of materials.** The report, plan and HTML views gain a "Bill of materials" table listing each existing leaf's kind, name or url, version or rev, license, and the nodes that depend on it. The result gains `bill_of_materials`.

### Faithful previews (A1)

- Adopt preview (bootstrap and existing), extend preview, propose preview and tidy preview build the commands apply would commit and run `dryRun` over them.
- Adopt previews also resolve each leaf's tests. A leaf without tests adds `"no tests discovered; write <colocated name>"`, and every oversized note is added.
- The result gains `would_refuse`.

### Batched rounds, ledger cache (B1 B2)

1. When the runner has `batch` and a reverify round has two or more leaves whose resolved commands share the runner prefix and are not exclusive, the round runs one command: `runner.command + all their test files + batch.args` (with `{report}` set to a temporary file).
2. It reads the report and wraps the probe so that each leaf's `runTest` returns a synthesized run: exit 0 when every one of the leaf's test files passed, else 1, with `batched: true`.
3. If the report is missing or a leaf's test file is absent from it, that leaf runs its own command.

Red and mutation checks stay per leaf. The test run gains `batched?: true`; the build verdict and the ledger build (`.exactOptional()`) carry it, and the event outcome pick includes it.

The ledger file adapter caches the parsed ledger by path with `(ino, size, mtimeMs)` and checks them with `stat` before reusing. A write refreshes the cache.

### Dispatch, test-first briefs (C1 C2)

- The config gains `builder?: { command: string[], concurrency: 1–3, timeout_ms, attempts: 1–3 }`.
- `dispatchInWorkspace(context, { workspace, apply: false, limit: 1–500 = 50, node_ids? })`:
  - Without `apply`, it returns the leaves it would dispatch and the command.
  - With `apply`, it runs rounds of up to `builder.concurrency` leaves. For each leaf:
    1. `claimInWorkspace` with agent `ia-dispatch-<k>`;
    2. write the brief to `.ia/briefs/<id>.md` (store `writeBrief?`);
    3. run `builder.command + [briefPath]` with `probe.runTest` and `builder.timeout_ms`;
    4. `submitBuildInWorkspace` with the decision's planned files and resolved tests (`require_red: true` for a test-first leaf);
    5. on a failure or refusal, append `## Attempt <n> failed\n<reason>` to the brief and repeat, up to `attempts`;
    6. release the claim.
  - It stops when nothing is claimable or `limit` is reached, and returns `dispatched: { node_id, attempts, passed, reason? }[]`.
  - With no builder config, it is an input error.
- A test-first brief is used when `resolveTests` finds no tests. The brief gets a first section: "Write `<colocated test>` first from the interface and test plan; it must fail before the implementation exists."

## Waves

| Wave | Builder A                                          | Builder B                                                  | Builder C                                                                                                   |
| ---- | -------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 1    | Existing-software leaves in the domain (D1)        | Dry run, dependency compression (A1 C3)                    | Test reports; batch, builder and registries config fields; synthetic workspaces; command fuzz (B1 C1 A2 A3) |
| 2    | Pin adapters, existing submit and staleness (D1)   | Faithful previews, batched rounds, ledger cache (A1 B1 B2) | Dispatch, test-first briefs (C1 C2)                                                                         |
| 3    | Prior art, adopt externals, bill of materials (D2) | Surfaces: `dispatch_invention`, texts, contracts, CLI      | Boundary tests: pins on a real lockfile and git checkout, fake builder dispatch, scale suite at 512         |
| 4    | Docs                                               |                                                            |                                                                                                             |

## Acceptance

- IA adopts its own files from nothing: every external import becomes a pinned existing leaf, with a bill of materials, built with batched runs (`npx vitest run` with `--reporter=json --outputFile={report}`) and concurrency 2, after a preview reporting `would_refuse: []`. The target is under half of v6's 243 s.
- `dispatch-invention` builds a small synthetic invention with a fake builder.
- The scale suite and the fuzz pass in the normal suite.
- The repo gates pass.
