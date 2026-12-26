# Adopt and grow an existing project

Use adoption to create or extend an IA ledger from an existing source tree. IA can derive the layout and build evidence from the files and test runner without a model. The coding harness decides which behavior to preserve or change and checks the resulting product against its requirements. For research-backed design and new implementation, see the [architecture workflow](../../architecture/README.md).

## Adopting existing code

`adopt-invention` (MCP `adopt_invention`) takes 1 to 512 existing workspace
files (`files`) and does what extend, gather, decide and build do separately.
Request fields: `apply` (default false: preview and write nothing), `build`
(default true; false stops after deciding), `require_red`, `concurrency`,
`expected_revision`, and, for a new invention, `name` and `goal`.

When the workspace already holds an invention, the files are placed as
`extend-invention-tree` places them, each new leaf is drafted from its source
and decided `buildable` (interface from its exports, `estimated_loc` as the
measured size capped at 120, the planned files, the discovered tests), and the
tree is reverified with `include_unbuilt` and `concurrency`. An architecture-first workspace still requires grounded knowledge and an admissible design before it can build. Review and record REA evidence for the adopted leaves when those requirements apply.

### Adopting from nothing

When the workspace has no `.ia/invention.json`, the same call bootstraps one:

```sh
ia adopt-invention '{"workspace":"/work/app","files":["src/a.ts","src/b.ts","src/c.ts"],"apply":true,"concurrency":4}' --json
```

1. If `.ia/config.json` has no test runner, IA infers one (see below) and, with
   `apply`, writes it. The reasons are returned as `reasons`.
2. It starts an invention, named `name` or else the workspace directory's name,
   with `goal` or else `Rebuild <n> files in build order.`.
3. It reads the files' imports, orders them dependencies-first and lays them out
   as one binary tree in build order. Every split is `integration: "none"`.
   Each cut leaves a quarter to three quarters of the lines on each side, so the
   tree stays shallow. Small files share a leaf of up to 120 lines and 64 files;
   one file may spill to 240 lines. A file over 240 lines or a leaf needing more
   than 64 dependencies stays undecided, and `limitations` says to split it.
4. Each leaf is gathered from its source and decided `buildable` from that
   source, as for an adopted leaf in an existing tree. The layout's own leaf
   decisions are not applied; the source-drafted ones replace them.
5. It reverifies with `include_unbuilt`, `keep_going` and `concurrency` until
   complete, unless `build` is false or a leaf stayed undecided. A failed leaf
   and its dependents are set aside while everything else builds.

Every external import (an npm, PyPI, crates or Go package the files use) becomes
a pinned existing leaf in an "Existing software" subtree at `1.1`, ahead of the
source files at `1.2`, and the importing leaves depend on it. The result has a
`bill_of_materials`; see the [reuse guide](invent-anything-reuse.md).

`apply: false` on an empty workspace returns the proposed layout and the
drafted placements and writes nothing. Previews of adopt, extend, propose and
tidy also return `would_refuse`: the refusals each node would meet on apply, so
a clean preview (`[]`) means an apply fails only on what changed since. A failure while adopting a leaf stops
the run and is reported in `limitations`; the tree built so far is kept. Adopt
needs a runner config; the bootstrap infers one when there is none, an
existing tree does not.

## Configure the runner

`configure-invention` writes `.ia/config.json`, and works before an invention
exists. Request: `workspace`, `detect` (default false), `test_runner`
(`command`, optional `focused_command`, `focused_pattern` and `exclusive`) and
`apply` (default false). It also takes `test_runner.batch`, `builder` and
`registries` (see the [reuse guide](invent-anything-reuse.md)), and merges the
fields you give into the existing config. It returns `config` and `reasons`. `exclusive:
"focused"` (or `"all"`) tells IA that the focused (or every) runner command
cannot run beside another one, for example because it takes a lock; IA then
runs those builds one at a time at any `concurrency`.

```sh
ia configure-invention '{"workspace":"/work/app","detect":true}' --json
ia configure-invention '{"workspace":"/work/app","detect":true,"apply":true}' --json
```

- An explicit `test_runner` wins over detection.
- To configure another field, such as `builder`, supply that field on its own. Supply `test_runner` or `detect: true` when configuring the runner.
- Without `apply` nothing is written. The write is validated with the config
  schema.
- Detection reads the workspace's `package.json` and the names of the top-level
  files. In this order: vitest in dependencies or dev dependencies gives
  `npx vitest run`; jest gives `npx jest`; a `scripts.test` entry gives
  `npm test --`; `pyproject.toml`, `pytest.ini` or `setup.cfg` gives
  `python -m pytest`; `go.mod` gives `go test`; `Cargo.toml` gives
  `cargo test`, and a `Makefile` gives `make test`. Otherwise detection returns "no known test runner found".
- Detection only proposes a runner; you may override it.

## Tidy glue-free splits

`tidy-invention-tree` (MCP `tidy_invention_tree`) finds every split with no
`integration` setting and no build files, in pre-order, and switches each to
`integration: "none"` in one logged batch, one `decide` command per split.
Request: `workspace`, `apply` (default false) and `expected_revision`. The
reply lists `tidied`; without `apply` it is a preview. Use it on a tree made
before splits defaulted to `none`, instead of one `decide` call per split.

## Golden logs: never change what a logged command means

Every accepted command is in `.ia/events.jsonl` and replaying the log must
reproduce the ledger, so a command that was valid once must mean the same
forever. The rule: **never change what an already-logged command means; add an
optional field instead.**

Small logs in `tests/fixtures/invention/golden/` guard it. Each `<name>.jsonl`
replays through the normal test suite to its fixed `<name>.ledger.json`, in
the shapes older versions wrote (for example an insert without `integration`).
A change to the meaning of a logged command then fails a test in seconds.

The logs are written once by `tests/fixtures/invention/golden/generate.ts`.
Only run it to add a new log, then commit the new files and leave the old
ones untouched. Do not regenerate to make a failing test pass: that hides a
replay-compatibility break.

## Review what a change touches

`inspect-invention <workspace> --view impact --since <ref>` lists what a change
since a git ref touches. `since` is a git ref such as `origin/main` or
`HEAD~1`: 1 to 200 characters, no leading `-`, only letters, digits and
`. _ / @ { } ~ ^ -`. IA runs git without a shell and takes the union of the
files changed since the ref, unstaged and staged changes, and untracked files
that git does not ignore. The reply has `impact`:

- `files`: the changed files.
- `changed`: the nodes owning them.
- `rebuild`: their ancestors that have integration tests (splits decided
  `integration: "none"` are skipped, the ancestors above them are kept).
- `rebuild_if_interface_changes`: the transitive `depends_on` dependents,
  which the interface cutoff may spare.

Each list is in build (post-)order. A file no node owns is listed in `files`
only. Without `since` the view is refused.

## Share the tree

- `inspect-invention <workspace> --view html` returns `html`, one
  self-contained page: inline styles only, no scripts and no network, all text
  escaped, light and dark colours. It shows the name, goal, verdict and
  progress, and the tree as nested collapsible nodes with a status badge, the
  knowledge, the decision, files and tests, and the build's size, spill and
  mutation score.
- `inspect-invention <workspace> --view digest --node-id <id>` returns
  `subtree_digest`: a sha256 over the sorted `node_id:sha256` lines of every
  build file in that node's subtree, or null when the node or any node below
  it is not complete.

## Mounting another invention's node

A `buildable` decision may declare
`"mounts":{"workspace":"/abs/other","node_id":"1.2","digest":"<subtree digest>"}`.
When the node is submitted, IA reads the other workspace's ledger and requires
that node to be complete, its subtree digest to equal the pinned digest, and
the files on disk there to match their recorded digests. Otherwise it refuses
with `mount_drift`: the other ledger is missing, the node is unknown or not
complete, the digest changed, or a file changed on disk. The node's own tests
still run and the build records `mounted_from`.

## Watch (CLI only)

`watch-invention <workspace>` is a CLI command, not an MCP tool. It watches the
workspace, debounces changes, runs `reverify-invention`, and prints one JSON
status line per run until you press Ctrl-C. It ignores `.ia`, `node_modules`,
`dist` and `.git`, so the ledger's own writes do not trigger it.

## Limits

Language coverage varies by operation. The import audit recognizes quoted C includes. Test commands run with your permissions, including in temporary workspace copies. Use `watch-invention` from the CLI.
