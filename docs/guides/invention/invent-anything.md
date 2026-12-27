# Invent Anything

Invent Anything (IA) gives a coding harness a shared CLI and MCP workflow for designing, building and verifying software. The harness interprets the goal, checks that decisions match the requirements and decides when the product is ready to deliver. IA records the decomposition and evidence, coordinates builders, measures submitted files and runs the requested checks. Optional planner, builder and reviewer commands help carry out those steps.

For a new product, connect your harness to IA and REA MCP, then start with `architecture_first: true`. Use REA to study analogous implementations and record what each node is, does and how it works. Label the claims as observed, derived or inferred. Split by responsibility until each leaf is a grounded fact, a buildable unit estimated at up to 120 non-blank lines, or an explicit blocker. Save the architecture before implementation, provision any required tools, then build and integrate from the leaves upward. See the [installation guide](../../installation.md), [architecture workflow](../../architecture/README.md) and [Tool Creator guide](tool-creator.md).

The ledger's `complete` phase means the root's recorded build conditions are satisfied. A buildable leaf records a passing test command or a validated pin. A split with `integration: "none"` completes with its upstream nodes. For delivery, the harness checks the original acceptance criteria, confirms architecture and implementation agree, and reports any remaining verification gaps. See the [product contract](../../specs/invention/autonomous-delivery/spec.md#ad-08--completion-is-a-product-claim).

## Guided workflows

For large projects, keep a [versioned requirement matrix](project-operations.md#track-requirements-and-unknowns) and attach REA evidence as you investigate each module. On resumption, compare the latest checkpoints with the original request before scheduling new work. Use [installed guidance](engineering.md#find-an-installed-instruction) to retrieve a single section from the terminal or MCP.

Use the native MCP prompt by name or call IA’s `guided_workflows` tool. Choose `invent_anything` for end-to-end work. For a checkpoint, select the smallest workflow that answers the current question. The coding host follows the instructions and calls the [underlying tools](tool-inventory.md). Listing and rendering leave the workspace unchanged and perform no research, downloads, builds or tests.

| Workflow              | Use it to                                                           | What to take forward                                           |
| --------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| `invent_anything`     | Deliver from a goal, paper or SRS                                   | Tested product, installation steps and acceptance evidence     |
| `design_architecture` | Map requirements to interfaces and tests                            | Authored design and revisioned architecture snapshot           |
| `research_module`     | Study an implementation with REA or recursively decompose a gap     | Mechanism, adaptation, cited evidence and distinguishing tests |
| `acquire_reference`   | Locate an authorized analogue and optionally retrieve an archive    | Source identity, digests, REA evidence and limitations         |
| `create_toolset`      | Compare existing tools, build missing capabilities and measure them | Tool decisions, qualified registry IDs and the parent task     |
| `build_and_integrate` | Claim ready work, submit tested builds and connect modules          | Recorded build results and integration checks                  |
| `adopt_and_extend`    | Map a repository or changed files to a design                       | Reviewed ownership, dependencies and updated design            |
| `resume_invention`    | Recover progress after interruption                                 | Last verified state, changed assumptions and next operation    |
| `verify_delivery`     | Audit the real product and revisit failed checks                    | Requirement dispositions, passing evidence and exact blockers  |

List the available workflows and render a module investigation from the CLI.

```sh
ia guided-workflows --json
ia guided-workflows --action render --workflow-id research_module \
  --arguments-json '{"workspace":"/work/pulse","node_id":"1.1","question":"How should the parser handle partial lines?"}' --json
```

For the equivalent MCP calls, send `{"action":"list"}` and then the following request to `guided_workflows`.

```json
{
  "action": "render",
  "workflow_id": "research_module",
  "arguments": {
    "workspace": "/work/pulse",
    "node_id": "1.1",
    "question": "How should the parser handle partial lines?"
  }
}
```

Use the string arguments advertised by the selected workflow. All workflows need an absolute workspace path and `invent_anything` also requires a name. For a paper or specification, set `input_kind` and `source_reference` on the design or end-to-end workflow. The host opens the original document and preserves its citations. A path in a rendered prompt grants no permissions.

For example, a host investigating partial lines can use REA to inspect a streaming reader, record its buffer ownership and end-of-file handling, and test a line split across two reads. If the analogue leaves encoding behavior unresolved, research the decoder as a child. Update the parent architecture, assess tool needs, and return to the product. A passing parser test still leaves integration and acceptance to check.

The shared ledger operations are also MCP tools (`start_invention`, `record_invention_knowledge`,
`decide_invention_node`, `submit_invention_build`, `inspect_invention`,
`propose_invention_tree`, `gather_invention_knowledge`, `claim_invention_node`,
`publish_invention_to_catalog`, `search_invention_catalog`,
`extend_invention_tree`, `reverify_invention`, `survey_invention_tests`,
`verify_invention`, `adopt_invention`, `configure_invention`,
`tidy_invention_tree`, `dispatch_invention`, `plan_invention`,
`harden_invention`, `repair_invention`). This guide uses the CLI. JSON-based
commands accept one positional request as inline JSON, a file path or `-` for
standard input. `inspect-invention` takes a workspace plus `--view`, `--node-id`
and `--verify-files`. The workspace is an absolute path; the ledger lives at
`.ia/invention.json` inside it.

If REA already recovered sources, `propose-invention-tree` with a `source_dir`
proposes a first decomposition; `apply: true` records it on a fresh invention.
For code that already exists, `adopt_invention` (below) does the whole tree.

For advice on decisions and sizing, see the [Invent Anything skill](../../../skills/invent-anything/SKILL.md).

## Example: a word counter

This manual CLI example demonstrates the ledger operations. The goal is a CLI that counts the words in its input. It splits into a counting function and a report formatter, joined by a small entry point. For grounded research and development with a coding harness, follow the [architecture workflow](../../architecture/README.md).

### Start

```sh
ia start-invention '{"workspace":"/work/wc","name":"word-counter","goal":"A CLI that prints the number of words in its input."}' --json
```

Every command returns the invention's projection, with the single `next` step
and the nodes buildable now (`ready_to_build`), for example
`"next": {"action": "record_knowledge", "node_id": "1"}`.

### Record knowledge

A node needs knowledge before it can be decided; mark each source honestly.

```sh
ia record-invention-knowledge '{"workspace":"/work/wc","node_id":"1","what_it_is":"A program that reads text and reports a count.","what_it_does":"Splits input on whitespace and prints the number of pieces.","how_it_works":"Reads all input, splits on whitespace runs and counts the non-empty pieces.","sources":[{"basis":"inferred","reference":"the usual behavior of wc -w"}]}' --json
```

### Decide: split

```sh
ia decide-invention-node '{"workspace":"/work/wc","node_id":"1","decision":{"kind":"split","glue":"main reads stdin, counts, then formats the count.","children":[{"title":"Counter","goal":"Count whitespace-separated words in a string."},{"title":"Report","goal":"Format a count as a line of output."}]}}' --json
```

The children are `1.1` and `1.2`. Node ids encode position, so they are
fixed. Record knowledge for each child the same way, then end each as a leaf:

```sh
ia decide-invention-node '{"workspace":"/work/wc","node_id":"1.1","decision":{"kind":"buildable","interface":"countWords(text: string): number","approach":"Trim, split on whitespace runs, count non-empty pieces.","test_plan":"Empty string is 0; one word; repeated spaces; tabs and newlines; unicode letters.","estimated_loc":15,"depends_on":[]}}' --json
```

Node `1.2` is decided the same way (`formatReport(count: number): string`).
When both leaves are decided, building opens and `ready_to_build` lists `1.1`
and `1.2`.

### Build

Hand each ready node to its own builder, along with its brief, the
self-contained contract from `inspect-invention --view brief --node-id 1.1`. A
builder writes the tests first, then the files, then submits them with
`require_red: true`. IA runs the tests against empty stubs. The command must
finish with a nonzero exit code before the real build runs. A pass gives
`tests_not_red`. A timeout, cancellation, runner error or missing exit code
leaves the red check incomplete. The test command runs in
the workspace with no shell. Existing files a node edits go in `edited_files`
and count only the lines added since the invention's base commit.

```sh
ia submit-invention-build '{"workspace":"/work/wc","node_id":"1.1","files":["src/countWords.ts"],"test_files":["src/countWords.test.ts"],"test_command":["npx","vitest","run","src/countWords.test.ts"],"require_red":true}' --json
```

The reply carries `build: { passed, exit_code, loc, timed_out }`.

With a runner config (see below) `test_files` and `test_command` may be
omitted: IA discovers the tests and builds the command.

A failing test is a successful call whose `build.passed` is false; read
`output_tail`, fix the files and submit again. Submit `1.2` the same way. The
glue node `1` then builds its entry point, with a test over the two children
working together. A glue node with nothing to join but its children's tests may
submit only `test_files`.

```sh
ia submit-invention-build '{"workspace":"/work/wc","node_id":"1","files":["src/main.ts"],"test_files":["src/main.test.ts"],"test_command":["npx","vitest","run","src/main.test.ts"]}' --json
```

### Inspect and verify

Do not rely on a builder's report. Inspect the tree, and re-hash the built files
to find any that changed since they were verified:

```sh
ia inspect-invention /work/wc --view tree
ia inspect-invention /work/wc --verify-files
```

The `diagram` view is a Mermaid flowchart and `history` lists logged events.
Submit also refuses a build that imports a file owned outside its upstream set
(`undeclared_dependency`).

In this example, `phase: "complete"` means the recorded root test passed over the finished children. Check the word counter against the original input and output requirements before delivering it. IA marks affected nodes for rebuilding when their upstream build or interface stamps change.

## Knowledge, order and parallel builders

- **Gather knowledge.** For the guided workflow, use REA MCP to analyze the reference implementation and export its evidence bundle. `gather-invention-knowledge` can draft a node's knowledge from that bundle, a local `target` such as a binary or archive, or workspace `source` files. The local target path uses IA's built-in artifact inspection and saves evidence to `.ia/evidence/<node>.json`. Review the draft, evidence IDs and suggested probes before applying it. An empty evidence bundle is refused.
- **Dependency proposals.** `propose-invention-tree` defaults to
  `strategy: "dependency"`: it reads imports (TypeScript/JavaScript, Python, Go,
  Rust), collapses cycles and orders units dependencies-first, so every leaf
  carries `depends_on`. `strategy: "directory"` keeps the folder-based split.
- **Planned files and swap.** A `buildable` decision may list planned `files`;
  importing a file planned for a later node is refused (`tree_order`). `swap`
  (`{"kind":"swap","with":"1.2"}`) exchanges two subtrees and keeps builds.
- **Waves and claims.** `inspect-invention --view waves` lists what can be built
  at the same time. `claim-invention-node` (`agent`, optional `node_id`,
  `ttl_ms`) leases a ready node and returns its brief; `release: true` gives it
  back. Pass the same `agent` to `submit-invention-build`. A node claimed by
  another agent is refused with `claimed_elsewhere`; with nothing left the claim
  is refused with `nothing_to_claim`.
- **Interface early cutoff.** A dependency rebuilt with an unchanged public
  interface leaves its `depends_on` dependents complete; a parent split is
  rebuilt whenever a child is.
- **Isolation.** `"isolate":true` on `submit-invention-build` runs the red and
  mutation checks in a temporary copy, so parallel builders need not take turns.
- **Mutation check.** `"require_mutation":{"min_score":0.6,"max_mutants":8}`
  mutates the implementation one small change at a time and runs the tests per
  mutant. A timeout counts as a killed mutant. A low kill ratio is refused
  with `tests_weak` and lists survivors, each
  with its column and the original and replacement text. It uses the same crash-safe
  staging as the red check, or a copy with `isolate`.
- **Spill.** Decisions estimate within 120 lines; a built node may reach 240
  (`spilled`); over that is refused with `loc_limit`.
- **Catalog.** `publish-invention-to-catalog` appends each complete buildable
  leaf to a catalog file; `search-invention-catalog` ranks entries for a query.
  `prior_art` may cite `catalog:<entry_id>`; `reuses` is the checked form.
- **Report.** `inspect-invention --view report` prints the verdict, tree,
  constraints, knowledge sources and history as Markdown.

## Gathering from source

`gather-invention-knowledge` with `"source":"src/parser"` (a file or folder in
the workspace) drafts a node from code: what it is from the leading doc comment,
what it does from the exported API and its doc comments (TypeScript/JavaScript,
Python, Go, Rust), how it works from internal imports and the upstream nodes
that own them. Sources cite the files as `observed`, with no `evidence_id`.
`apply: true` records the draft; a source with no files is refused.

## Find a required reference

Claude Code or Codex decides where to search and which implementation fits. It can use local material, GitHub repositories, official releases, documentation, available web search and authorized torrents. IA’s Archive tools cover one catalog. If a necessary implementation remains unavailable, the host should make a concrete request.

> I need the version 2 importer to verify how it handles partial records. The public repository only contains version 3 and I found no matching release in the archive. Can you provide the version 2 source, a local installation path, a repository link or exported REA evidence?

Record the open question against the affected module, continue independent work, and check the supplied reference with REA when it arrives. This applies recursively to missing tools as well. Preserve the distinction between an exact reference and an analogue.

## Find and acquire an archival reference

A source build of IA provides the MCP tools `torrent_find` and `torrent_download`.
They are available from the CLI as `ia torrent-find search.json` and
`ia torrent-download download.json`. Use them to find software on Internet
Archive that you have permission to acquire and inspect.

Save the search request as `search.json` or pass the same fields to
`torrent_find`. `query` is required and `limit` is optional. The search
sends the query to Internet Archive and returns candidate item identifiers.

```json
{
  "query": "open source command line word counter",
  "limit": 5
}
```

Check the selected item's upstream source, license or other rights, and
available integrity information. Save the download request as
`download.json` or pass it to `torrent_download`. Set `identifier` to the
chosen Internet Archive software item identifier and `workspace` to an absolute
workspace path. `max_bytes` (default 256 MiB) and `timeout_seconds` (default 120)
are optional.

```json
{
  "identifier": "replace-with-authorized-item-id",
  "workspace": "/absolute/path/to/workspace",
  "max_bytes": 104857600,
  "timeout_seconds": 120
}
```

The default preview runs offline without writing files. To inspect the torrent before downloading, set `inspect: true`. IA checks the software category and fetches metadata only. Review `entries` and `total_bytes`. Remove `inspect` and pass the returned `info_hash` as `expected_info_hash` to reject changed torrents. Set `apply: true` to
authorize the download and write its files. IA fetches the item's v1 torrent
metadata and file bytes using HTTPS web seeds. IA verifies each piece and
returns the destination directory, the `info_hash`, the `torrent_url`, and
`files` entries with a path and SHA-256 digest.

Record the item identifier, upstream source, version, license or rights
information, and file digest as available. Compare the download with a trusted
upstream checksum or signature when available. Treat the files as untrusted
data and inspect them with REA. Never auto-run downloaded files. Export the
resulting REA evidence and cite it in the IA ledger when it informs a decision.

## Growing a tree

```sh
ia extend-invention-tree '{"workspace":"/work/wc","files":["src/stats.ts"]}' --json
ia extend-invention-tree '{"workspace":"/work/wc","files":["src/stats.ts"],"apply":true}' --json
```

Each new file becomes a leaf right after the latest node it imports from, or
right before the earliest node that imports it, with a new split inserted so the
tree stays binary and every dependency points backwards. Builds and
`depends_on` are kept and renumbered. Without `apply` the reply lists
`placements`; with it each insertion is logged as an `insert` event. A file that
cannot be ordered is refused with `tree_order`. Then gather, decide and build.

## Stale nodes and maintenance

A built node whose files changed after its build is `stale` once files are
verified (`--verify-files`, reverify or verify): dependents wait and its next
action is `rebuild`.

```sh
ia verify-invention '{"workspace":"/work/wc"}' --json
ia reverify-invention '{"workspace":"/work/wc","limit":20,"require_red":true}' --json
ia survey-invention-tests '{"workspace":"/work/wc","isolate":true}' --json
```

- `reverify-invention` re-runs the recorded builds of stale nodes, always the
  earliest in build order, until none is left, `limit` is reached or a build
  fails. `limitations` explains a stop; `rebuilt` and `remaining` list the rest.
  `concurrency` (1 to 8) rebuilds nodes that do not depend on each other at the
  same time, in rounds; above 1, `require_red` checks run in sandboxes.
  `include_unbuilt` also builds never-built nodes whose tests IA can discover.
  `keep_going` sets a failed node and its dependents aside and rebuilds the
  rest, listing every failure. Glue-free splits are skipped: they complete by
  themselves. One call rebuilds a node at most once; a node that passes but
  still differs from its recorded build is named in `limitations`.
- `survey-invention-tests` mutation-checks every built leaf (or `node_ids`) and
  reports a score per node (`min_score` 0.6, `max_mutants` 6). Each weak node
  gets a Markdown brief of its surviving mutants, their lines and columns, the
  original and replacement text, and the test that would kill each. `ignore` lists survivors judged equivalent (see "Test
  runner, discovery and mutations").
  With `isolate`, the survey workers find survivors in sandboxes, and then every
  survivor is re-run once more, one at a time, in the workspace itself. The file is
  put back and checked byte for byte after each run. A survivor that the tests kill
  there is not a survivor: it is listed in `unconfirmed` with the reason, does not
  lower the score and is left out of the brief. This catches tests that only fail
  in the real workspace, such as ones run through an exclusive test wrapper. If a
  confirmation cannot run, the survivor stays and `limitations` says so. Without
  `isolate`, mutants already run in the workspace and nothing is confirmed again.
  Rows journalled before v11 still resume.
- By default `verify-invention` runs no tests. It checks that every built file matches its
  digest and that the event log replays to the ledger, and returns
  `verification: { ok, problems }`. The command exits non-zero when `ok` is
  false, so CI can gate on it. When workspace source files sit in a directory
  that holds a file some node owns, but no node owns them, `verification` also
  lists them as `unowned_files`. They are warnings: `ok` and `problems` do not
  change. A node owns the files its `buildable` decision plans, the files and
  test files of its build, and the paths its test command names (a runner
  script, for example). Test files are never listed, and `.ia/` and
  `node_modules/` are skipped. `"report":"junit"` adds a `junit` string: one
  test case of file digests per built node and one for the event replay. See
  the [verification guide](invent-anything-ci.md).

## Test runner, discovery and mutations

Declare the runner once in `.ia/config.json`:

```json
{ "test_runner": { "command": ["npx", "vitest", "run"] } }
```

IA appends the test paths to `command`, or to `focused_command` when any path
matches `focused_pattern` (a regular expression; both optional). `exclusive`
(`"focused"` or `"all"`) runs those commands one at a time. Invalid JSON,
unknown keys and a bad pattern are refused; a missing file means no runner.

- **Discovery.** A node's tests are the colocated tests of its files
  (`x.test.ts`, `x.spec.ts` and `.tsx`, `.js`, `.mjs` variants, `test_x.py`,
  `x_test.py`, `x_test.go`) plus every test file that imports one of them. A
  path counts as a test when it matches those names, or as its runner would
  find it by default: code under `__tests__/` (jest), JavaScript directly in
  `test/` (mocha) and Rust directly in `tests/` (cargo). Helpers, fixtures and
  data elsewhere under a tests folder are not tests. A file with no tests of
  its own is verified through the tests of the files importing it, up to two
  hops, so a helper module counts as tested through its wrapper.
- **Submit without a command.** `submit-invention-build` may omit
  `test_command` and `test_files`; IA resolves both from the node's files and
  the config; with no runner config or no tests it refuses. A build takes up to
  2048 test files and 2048 command arguments.
- **Mutation operators.** Besides comparison, boolean and number edits:
  `call->removed` (a lone call statement is blanked), `if-negate` and
  `while-negate`, and `return->empty` (`return undefined;` in TS/JS,
  `return None` in Python; Go and Rust are skipped).
- **Exact sites.** A mutant is one site: it records the column and the original and
  replacement text. A line with several sites of one operator (`.min(1).max(4000)`)
  now gets one mutant per site, where it used to get only the first. The mutant count
  can be higher than before on such lines, and the sample under `max_mutants` can
  differ. Confirmation in the workspace re-applies exactly that mutant. Journal rows
  written before columns existed still parse.
- **Ignore.** `require_mutation.ignore` and the survey's `ignore` take
  `{ "file", "line", "operator", "reason" }` entries (up to 64), with an optional
  `"column"`. Without `column` the entry covers every site of that operator on the
  line; with it, one site. A matching survivor leaves the score and is counted as
  `ignored` in the build.

## Glue-free splits

A split decided `"integration":"none"` has no files or build; it completes when its children and `depends_on` are complete. Its stamp is
derived from its children, so a parent still goes stale when a child is rebuilt.
Splits made by `extend-invention-tree` are `none`. Decide
`{"kind":"integration","integration":"none"}` (or `"tests"`) to switch an
existing split without reopening it; a build for a `none` split is refused
(`not_buildable`).

## Adopting existing code, from nothing

`adopt_invention` (CLI `adopt-invention`) takes 1 to 512 existing files and
does extend, gather, decide and build in one call. With no invention yet it
starts one, orders the files by their imports, lays out the tree and builds it
until complete. `configure-invention` writes or detects the runner config before
that, and `tidy-invention-tree` switches glue-free splits to
`integration: "none"` in one call. Both work from the CLI or MCP. The
[growth guide](invent-anything-growth.md) covers them, with impact, HTML and
digest views, mounts, golden logs and watch.

## Reuse, dispatch and batched tests

Existing software is a leaf, not something to rebuild. A `buildable` decision
with `existing: { source, license? }` (`package`, `git`, `tool` or `image`) is
pinned and submitted with `files: []`; a missing pin is refused with
`existing_missing`, and a changed pin makes only its dependents stale.
`gather-invention-knowledge` with `prior_art: true` lists candidates before you
split (local first; remote registries only when `.ia/config.json` lists them).
Adopt records every external import as a pinned leaf in an "Existing software"
subtree, and `inspect-invention --view bom` lists them as a bill of materials.

`dispatch-invention` hands the ready leaves to the `builder` command set in
`.ia/config.json`; it previews by default and runs the user's command with their
permissions (not a sandbox) with `apply: true`. A leaf without tests gets a
test-first brief and is submitted with `require_red`. `test_runner.batch` lets
`reverify-invention` run one test command per round. The previews of adopt,
extend, propose and tidy return `would_refuse`. The
[reuse guide](invent-anything-reuse.md) covers all of this.

## Building systems

A `buildable` or `split` decision may carry `test_command`; `ia
invention-expect` passes when a long-running program prints what you expect;
`existing.source` may be a `file` pinned by `sha256`; the `builder` may be
`{ preset: "claude" }`; builder attempts are logged under `.ia/builds/`; and the
survey resumes from `.ia/survey.jsonl`. The
[systems guide](invent-anything-systems.md) covers them.

## Invent from a name

`ia invent "<name>" --goal ... --workspace ...` starts, configures, plans with a
`planner` (the `plan_invention` tool and `plan-invention` command), dispatches builders and verifies, with the
planner's answers validated by IA's own rules. The
[invent from a name guide](invent-anything-from-a-name.md) covers it.

`configure_invention` takes `builder` as `command` or `preset: "claude"`, with `model`
(default sonnet; the claude planner's `model` defaults to opus and it has no
`small_model` unless configured), `small_model`, `small_loc` (1 to 120, default 40 at dispatch),
`concurrency` (1 to 3), `timeout_ms` and `attempts` (1 to 3). A leaf whose
`estimated_loc` is at most `small_loc` is first built with `small_model`; a failed
attempt is retried with `model`. Routing applies to the claude preset only: an explicit
`command` ignores it. See [Cheaper builders](invent-anything-from-a-name.md#cheaper-builders).

## Cheaper planning

`configure_invention` also takes, on the `planner`, `small_model`, `small_depth` (1 to
16; 3 when unset) and `max_run_usd`, and on the `builder`, `max_run_usd`. A node whose
id has at least `small_depth` parts is planned with `small_model` first, and with
`model` once more if every attempt is refused; claude preset only. `max_run_usd` (a
positive dollar cap for one run) is passed to claude as `--max-budget-usd`. `plan_invention`
planned entries carry `model`, the model of the attempt that decided the node or of
the last attempt. Dispatched entries carry `spend_by_model` beside `models`. The `invent`
result has `spend_by_kind: { planner, builder }`. See
[Cheaper planning](invent-anything-from-a-name.md#cheaper-planning).

## Failure reporting

- **Could not start.** A planner or builder run that ends with no claude result (the
  command is missing, the wrapper failed before claude, or claude exited before it
  answered) is not a refusal. `plan_invention`, `dispatch_invention` and `invent` stop
  with a limitation that names the error. The entry for that node carries
  `not_started: true`, no attempt is counted for it, the node stays open, and a rerun
  continues. A cap hit gets one line, naming the cap and the setting to raise
  (`planner.max_run_usd` or `builder.max_run_usd`). No limitation carries more than
  400 characters of a run's output.
- **Type-only imports.** When adoption orders and groups TypeScript or JavaScript
  files by their imports, `import type`, `export type ... from` and imports whose names
  are all marked `type` add no edge. They are erased at build time and order nothing.
  A cycle made only of them no longer forms one unit. A mixed import keeps its edge.
- **`changed_since`.** `survey_invention_tests` and `reverify_invention` take a git ref
  and act on the leaves whose build or test files differ from it, or are new since it.
  `reverify_invention` also takes `node_ids`; with `changed_since` the two are a union.
  An empty selection is an ordinary result with a note, not invalid input. A selected
  leaf whose stale upstream is not selected stays in `remaining`.

## Tests that exercise a leaf

- **Reverify adds new colocated tests.** A colocated test of one of a leaf's files
  (`x.test.ts` beside `x.ts`, and the other test-file forms IA recognises) that exists
  now but is not among the leaf's test files is added to them when `reverify_invention`
  resubmits the build. The leaf is rebuilt as stale. With `changed_since`, a new
  colocated test counts as a change to its leaf.
- **A per-file command is rewritten.** When the recorded test command is the runner's
  command followed by the old test files, it is rebuilt with the new list. Any other
  command is kept, and the new file is only recorded.
- **Survey briefs name the test file.** A strengthening brief names the colocated test
  path for each file with survivors and says that a new file there joins the leaf on
  the next `reverify_invention`.
- **`node --test` directories.** A buildable decision whose `test_command` runs
  `node --test` on an argument that ends in `/` or names an existing directory is
  refused. List the test files or quote a glob.
- **Passes per model.** `.ia/costs.json` keeps `passed` beside `usd` and `runs` for each
  builder model, and the `invent` result has `small_model_passes` when the small model
  ran.

## Routing by track record

- **Builder size limit.** With at least 5 recorded runs of the builder's `small_model`
  in `.ia/costs.json` and at least 80% passed, a leaf up to twice `small_loc` (at most 120) starts on the small model. Under 50% passed, only leaves up to half of `small_loc`
  do. A failed small attempt is still retried with `model`. `dispatch_invention` and
  `invent` report `small_loc_used: { limit, reason }`.
- **Planner record per model.** `.ia/costs.json` keeps `planner_by_model` (`usd`, `runs`,
  `decided`). With at least 5 runs of the planner's `small_model` and at least 90%
  decided, it plans one level shallower than `small_depth`, never the root. Under 60%
  decided, one level deeper. `plan_invention` and `invent` report
  `small_depth_used: { depth, reason }`.
- **Where it is driven from.** IA is designed to be driven from Claude Code through its
  MCP tools. The CLI `ia invent` is the unattended path.

See [Cheaper planning](invent-anything-from-a-name.md#cheaper-planning).

## Compiler and end-to-end tests

- **Differential runner.** `ia invention-diff --subject '["node","out.mjs"]' --oracle
  '["node","oracle.mjs"]' --corpus "corpus/*.txt"` runs both argv arrays (no shell) on each
  corpus file, with the path appended or, with `--stdin`, the file on stdin. `--timeout-ms`
  sets the per-run limit (default 10000). It compares exit codes and stdout, ignoring
  trailing whitespace. It prints `N of N cases match` and exits 0, or prints up to five
  mismatches (file, both outputs cut to 400 characters, first differing line) and exits 1.
  A corpus that matches no file, or a command that cannot start, is a failure. For a
  compiler, the oracle is an interpreter of the same language. A leaf or split can use it
  as its `test_command`.
- **Pipeline splits.** The planning brief says a split whose parts run as stages needs
  integration `"tests"` and an end-to-end test, ideally a differential one.
- **End-to-end gaps.** `plan_invention` and `invent` list in `limitations` each split at the
  root or one level below whose second part depends on its first and that has no
  end-to-end test, and say to set integration `"tests"` with the `integration` decide
  kind. IA reports; Claude Code acts.

## Whole-suite verification and findings

- **Whole suite.** `verify_invention` takes `whole_suite: true`. It runs the workspace
  test runner once over everything. A failing run is a problem that quotes the lines naming
  the failing tests, and the result has `whole_suite` with the exit code and the output tail. Without
  the flag, verify runs no tests. `invent` runs the same check once the invention is
  complete and reports a failure as a limitation. Check that a `whole_suite` result is present when a suite is required. The harness checks whether the suite covers the original product requirements.
- **Unowned files.** `verification.unowned_files` lists files under the source and test
  folders that no node owns, test files included. It is a finding; it does not set `ok`
  to false.
- **Failed attempts.** At any concurrency, dispatch removes only new files
  at exact planned paths or implied boot inputs whose contents still match
  the attempt and that have no competing claim. Review `removed` and
  `unattributed` on the dispatched row. Replanning can remove superseded
  files but skips paths already removed or marked `unattributed`.
- **Survey.** A node whose mutation staging or baseline run fails gets no score, is
  `weak`, and adds a line to `limitations`. The survey goes on with the other nodes.
- **Decide.** A new buildable decision whose title, interface or approach names a file
  that another node owns or plans is refused with `undeclared_dependency`, naming the
  node to add to `depends_on`. It passes when that node is upstream given the decision's
  own `depends_on`. Naming an upstream node's file (an import) is fine. The check runs
  only on new decisions, never on replay or adoption.
- **Decision fault.** When `dispatch_invention` reports a row with `decision_fault: true`,
  `next` says to reopen that leaf and decide it again, quoting the refusal.
- **End-to-end gaps.** A split is not reported when it, or an ancestor split with
  integration `"tests"`, has a test command that runs `invention-diff`, or when a dependent
  leaf of its second part plans its own end-to-end test file (such as `tests/test_e2e.c`).
- **C.** `ia invent --runner c` writes a Makefile with `make test`, `tests/check.h`
  with `CHECK`, and tests in `tests/test_<name>.c` for `src/<name>.c`. Import scanning
  reads quoted C includes too. See [C workspaces](invent-anything-from-a-name.md#c-workspaces).

## Driving IA from a coding harness

A harness such as Claude Code or Codex can use the guided `invent_anything` prompt and work through the IA and REA MCP connections. See the [architecture workflow](../../architecture/README.md) for the full research loop.

1. Call `start_invention` with `architecture_first: true`. Use `configure_invention` if you need to set up a planner, builder or test runner.
2. Research each node with REA MCP and record the evidence behind its decisions. Use `plan_invention` for bounded planning work if configured. Inspect and save the architecture with `inspect_invention` and `view: "architecture"`. Review the toolset and provision missing tools before product builds.
3. `dispatch_invention` with `apply: true` builds the ready leaves, then every
   split with integration `tests` up to the root, using its recorded or decided
   test command. Those rows carry `glue: true`; a failed one has `passed: false`
   and the reason. You no longer submit glue by hand. With `node_ids`, only the
   splits you name are built.
4. A split whose test command only reruns its children's own tests checks
   nothing new; `limitations` says so. Give it a test that runs its parts together.
5. If a dispatch row has `decision_fault: true`, decide that leaf again: `decide_invention_node`
   with kind `reopen`, then a new decision that fixes the refusal. Do not dispatch the same
   decision again.
6. Run `verify_invention` with `whole_suite: true`, then compare the implementation and acceptance results with the original requirements. Continue until the delivery meets them or record the exact blocker and condition for resuming.

If the local IA checkout is rebuilt while its MCP server is running, IA can refuse work because the server loaded an older build. Reconnect to IA MCP after the build finishes, then repeat the call. For CLI use, start a new command.

## Hardening tests and repairing builds

Use `harden_invention` to strengthen the tests of built leaves under their
existing contracts. It requires a configured builder and starts work on the
selection immediately. Omit both `node_ids` and `changed_since` to select all
built buildable leaves. If you supply both, IA uses their union. The loop
surveys, strengthens weak tests, reverifies stale builds and surveys again.
Review `harden.stopped`, `harden.survivors` and `limitations`. To accept an
equivalent mutant, pass its location, operator and your reason in `ignore` on
the next call. `resume` defaults to true. Set it to false after increasing
`max_mutants` so the journal does not reuse the earlier sample.

Use `repair_invention` when a recorded integration check fails. The default
call previews the failed splits, their commands and suspect leaves in
`repair.preview` without starting a process. `node_ids` selects explicit
targets. With neither explicit targets nor `defects: true`, IA selects failed
splits. With `defects: true` it can select open defect groups from
`.ia/defects.jsonl` and use the leaf that owns the implicated stage. An explicit
`suspects` list scopes the leaves the builder may edit. A `change` order needs
both `suspects` and exactly one node whose recorded command checks the change.

Set `apply: true` to run a repair with the configured builder. Except for a
change order, IA first reruns the failing command. Only a completed nonzero
exit establishes failure. A timeout, cancellation, runner error or missing
exit code cannot establish failure on either the initial run or the old code.
IA runs the old tests and the failing command against the change. By default,
each changed leaf needs a new test that fails on the old code. Review `repair.nodes`,
`repair.skipped` and `limitations` before continuing. If the leaf contract
itself needs to change, submit an `amend` through `decide_invention_node`.
For bounded automatic repair of failed integration checks, set `repair: true`
on `dispatch_invention` or pass `--repair` to `ia invent`.
Both maintenance operations take an optional `max_usd` that stops further builder starts
when recorded spend reaches the cap. Builder commands run with your
permissions. Avoid concurrent edits while a run is checking or restoring files.

Hardening restores the leaf's sources before trying its tests. Repair restores
the failing node's tests before checking the suspect leaves. Unattributed new
files stop work on that leaf or node. IA leaves them in place and names them
in `reason`. On failure IA restores saved files in scope and removes only new
tests attributable to the affected leaves. It preserves other nodes' claims
and reports later edits detected during rollback. Review `reason`, `restored`
and `removed` in `harden.leaves` or `repair.nodes` before retrying.

```sh
ia harden-invention '{"workspace":"/work/wc","node_ids":["1.1"],"max_rounds":2}' --json --progress
ia repair-invention '{"workspace":"/work/wc"}' --json
ia repair-invention '{"workspace":"/work/wc","node_ids":["1"],"apply":true,"max_usd":2}' --json --progress
```

The CLI takes the same JSON fields as MCP. On these commands `--progress`
streams JSON lines to stderr. MCP clients can send a progress token to receive
`notifications/progress`.

## Reviewers and planner panels

`configure_invention` accepts an optional `reviewer` block. Supply exactly
one of `command` (the brief path is appended) or `preset: "claude"`. The
preset accepts `model` (default `opus`) and `max_run_usd` for a single run.
A custom command runs with the workspace user's permissions. Leaf reviews run
after tests pass and before the build is recorded. The default lenses are
`contract`, `interfaces` and `coverage`. Add `facts` to review claims
against their sources, or pass `lenses: []` to skip leaf review. Optional
`min_loc` and `max_depth` filter leaves. `concurrency` (1 to 3) and
`timeout_ms` bound reviewer work for each leaf. An upheld blocker can send a
build back for another attempt.

The optional `reviewer.completeness` setting defaults to true when a reviewer
is configured. On a completed tree, `ia invent` can run the completeness
critic and `verify_invention` requests it with `completeness: true`. This
option is independent of `whole_suite: true`. Read any returned
`completeness` findings alongside the suite result. Omitting the reviewer
block skips reviewer runs.

An optional `planner.panel` selects multiple candidate planners and a judge
for shallow nodes. Set `size` from 1 to 5 and `depth` to the number of
levels below the root to include. Depth 0 includes the root only. Size 1 uses
the single-planner path. A `panel` in the `plan_invention` request overrides
the workspace setting. Read the per-node panel result when present.

## CLI helpers for tests and review

These helpers run through the CLI. Their `--help` lists all arguments and
defaults. Configure their commands as argv arrays when a leaf or split needs
to run one of them as a test.

| Command              | Use                                                                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invention-boot`     | Run a multiboot image in QEMU with `--kernel` and a serial `--expect`, named `--frame` checks, or both. `--args-file` supplies extra emulator arguments.                         |
| `invention-frame`    | Describe a P6 screenshot with `--ppm`, check a frame file with `--expect`, or write a PNG with `--png`.                                                                          |
| `invention-image`    | Build a reproducible newc guest archive from `--manifest` and write it to `--out`. Manifest entries can compile a static guest program or copy a file under its guest path.      |
| `invention-trace`    | Use `normalize`, `slice` or `summary` on recorded register logs or trace files via `--input`. Normalization and slicing also need `--output`.                                    |
| `invention-regmap`   | Generate a C header from `--map`, compare a generated header with `--check`, or draft a map from a C header with `--draft-from` and inspect the result.                          |
| `invention-diff`     | Compare `--subject` with an `--oracle` or adjacent golden files (`--expected-ext`) on a `--corpus` glob.                                                                         |
| `invention-bisect`   | Locate the first bad point of an ordered sequence with `--test`, or with `--subject`, `--oracle` and `--file`. The varying argv accepts `{n}` or `{item}` from `--items`.        |
| `invention-fuzz`     | Compare `--subject` and `--oracle` on reproducible inputs produced by `--generator`. Set `--seeds` and `--seed-start` and optionally reduce saved disagreements with `--reduce`. |
| `invention-reviewer` | Run `claude [--model <model>] [--answer review\|completeness] <brief>`. The read-only preset prints the answer and records answer and cost sidecars beside the brief.            |

## Deeper gathering and the plan view

`gather-invention-knowledge` on a `target` takes `depth` (0 to 3, default 0).
Each level runs the next probes REA suggested (8 at most) and seals their
Evidence with the first inspection. Only probes needing just the target path
run; a failed one becomes a gap, `probe <op> failed: <reason>`.

`inspect-invention --view plan` returns `plan`: Markdown with a tree block (id,
title, split or leaf, files or glue, status) and a section per node with its
goal, knowledge, decision, files, tests and build. Regenerate spec docs from it
instead of keeping the trees by hand.

## Reuse by digest

A buildable decision may add `"reuses":{"catalog":"catalog.json","entry_id":"..."}`.
Submit then requires the node's files to carry the entry's digests, or refuses
with `catalog_drift`. The build records `reused_from`; its tests still run.

## Source scan

The source scan that `verify-invention` and the proposal workflow use is
git-aware. Inside a git repository it keeps only the files git shows (tracked and
untracked), so files ignored by `.gitignore` never appear. Outside a repository it
walks the directory as before.

## Scale and budget

- **Planner concurrency.** `configure-invention` takes `planner.concurrency` (1 to
  3, default 1) and echoes it. `plan-invention` then plans that many open nodes at
  once. `planned` lists nodes in the order they were decided.
- **Spend.** `plan_invention` and `dispatch_invention` results carry `spend: {
  usd, runs, input_tokens, output_tokens }` for the call, and each row of `planned`
  and `dispatched` has its own. It comes from the `.cost.json` files the claude
  presets write beside the brief and the attempt log.
- **Budget and empty workspaces.** `ia invent` takes `--max-usd` and `--runner
  node|python|c|kernel|kernel64`. See the [invent from a name guide](invent-anything-from-a-name.md).

## Known limitations

- **Language coverage varies by operation.** The import audit recognizes
  quoted includes in C source and headers. Other operations have their own
  supported inputs.
- **Model use is configurable.** Ledger checks and knowledge drafts run directly on recorded inputs. Planner, builder and reviewer commands may invoke models configured by the caller.
- **Claims are coordination, not security.**
- **The red and mutation checks edit files temporarily.** Unless `isolate` is
  set, they replace or mutate implementation files and restore them, even after
  a crash, on the next IA call. Parallel builders should use `isolate: true`.
- **A sandbox is not a security boundary.** `isolate` copies the tracked and
  unignored files and links `node_modules`; the test command, which runs with
  your permissions and no shell, is not sandboxed. Submit only commands you
  would run yourself.
- **There is one ledger per workspace.** `start-invention` refuses a workspace
  that already holds an invention.

## Tool Creator

Use `ia tool-creator '{"action":"list"}' --json` or call `tool_creator` on the same IA MCP connection. The [Tool Creator guide](tool-creator.md) covers research, creating child projects, publication and reuse.
