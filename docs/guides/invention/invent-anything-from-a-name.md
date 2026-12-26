# Invent from a name

`ia invent` runs the configured planner and builder in rounds, then verifies the recorded build. Give it a name, a goal and a workspace. The coding harness still owns requirement interpretation, acceptance and delivery. For a new architecture-first project, use the [guided IA and REA workflow](../../architecture/README.md) to start and design the project before dispatching builds.

## `ia invent`

```bash
ia invent "wc: count the lines, words and bytes of files given on the command line" \
  --goal "A CLI that prints the line, word and byte counts of each file argument" \
  --workspace /work/wc
```

`invent` is a CLI command only. It is not an MCP tool, because one call runs for
many minutes. The flags are:

- `--goal <text>` (required): what the invention must do.
- `--workspace <dir>` (required): the workspace directory.
- `--planner-model <m>` and `--builder-model <m>`: the claude model for each preset,
  which overrides the config. The claude planner defaults to `opus` and the builder to
  `sonnet`; a planner gets no small model unless `small_model` is configured.
- `--max-nodes <n>`: most nodes to plan across all rounds, 1 to 500 (default 100).
- `--rounds <n>`: most plan-then-build rounds, 1 to 20 (default 20).
- `--max-usd <n>`: stop once the claude spend reaches this many US dollars (see
  [Spend and budget](#spend-and-budget)).
- `--runner node|python|c|kernel|kernel64`: write a minimal project when the workspace has no test
  runner (see [Empty workspaces](#empty-workspaces)).
- `--nested`: plan and build nested workspaces with a shared budget.
- `--repair`: attempt bounded repairs of failed integration tests.
- `--progress`: one JSON event per line on stderr.

One run does this:

1. Starts the invention, or resumes the one in the workspace.
2. Configures it: a planner and builder you already set in `.ia/config.json` stay;
   a missing one becomes the `claude` preset, and a test runner is detected when
   the config has none.
3. Repeats rounds of `plan-invention` then `dispatch-invention` until the tree is
   complete, a round makes no progress, or the rounds run out. When a leaf the
   run planned fails to build, IA reopens it and the next round's planner brief
   says why (see [Replanning a failed leaf](#replanning-a-failed-leaf)).
4. Verifies the recorded build and prints `planned`, `dispatched` and
   `limitations`. On a complete tree, it can run the configured whole suite.

The exit code is 1 when verification fails or `limitations` is not empty.

## Planner and builder presets

`configure-invention` takes a `planner` beside the `builder`:

```json
{
  "planner": {
    "preset": "claude",
    "model": "sonnet",
    "small_model": "haiku",
    "small_depth": 3,
    "max_run_usd": 1.5,
    "attempts": 2,
    "concurrency": 1,
    "timeout_ms": 600000
  },
  "builder": { "preset": "claude", "model": "sonnet", "max_run_usd": 1 }
}
```

Give exactly one of `preset` and `command` for each. `attempts` is 1 to 3,
`concurrency` is 1 to 3 (default 1; see [Parallel planning](#parallel-planning)) and
`timeout_ms` is the time one run may take. `max_run_usd` is a dollar cap for one run
(see [Spend and budget](#spend-and-budget)). `small_model` and `small_depth` are for
the planner only (see [Cheaper planning](#cheaper-planning)). The planner command
receives the brief path as its last argument.

The claude presets run your installed Claude Code and account:

- The planner is `ia invention-planner claude --model <m> <brief>`. It runs
  `claude -p` with `--output-format json`, a `--json-schema` generated from IA's own
  schemas, only the read-only tools Read, Glob and Grep, and
  `--permission-mode default`.
- The builder is `ia invention-builder claude --model <m> <brief>`: `--permission-mode
  acceptEdits` and the tools Read, Write, Edit, Glob, Grep and Bash limited to
  `npm test`, `npx vitest`, `node --test`, `python -m pytest`, `python3 -m pytest`, `go test`, `cargo test` and `make test`. It runs with `--output-format json`
  and logs the result text, so the attempt log stays readable.
- With `max_run_usd`, each adds `--max-budget-usd <n>` to its claude command.
- Neither uses a flag that skips permissions.
- Both leave out your own Claude Code setup (CLAUDE.md files, skills, plugins, hooks
  and MCP servers): IA's brief carries what a run needs. With `ANTHROPIC_API_KEY` set
  they add `--bare`; without it (an OAuth login, which `--bare` cannot use) they add
  `--safe-mode`, which disables the same customizations while auth, built-in tools and
  permissions work normally. On one machine this cut a run's starting context from
  about 265,000 tokens to about 2,500, and a trivial haiku reply from $0.27 to $0.0005.

Safety: a planner or builder `command` runs with your permissions, in the workspace,
with no shell. This is not a sandbox. Configure only a command you would run yourself.

## Cheaper builders

Builder runs are most of the cost. A small leaf does not need the model a large one
does, so the builder can route by leaf size:

```json
{
  "builder": {
    "preset": "claude",
    "model": "sonnet",
    "small_model": "haiku",
    "small_loc": 40
  }
}
```

- A leaf whose `estimated_loc` is at most `small_loc` (1 to 120) is small. Its first
  attempt runs with `small_model`.
- `small_loc` has no default in the config file. When it is unset, dispatch uses 40.
- If that attempt fails, the next attempt runs with `model`. Later attempts never
  use the small model again. With `attempts: 1` there is no retry.
- Each dispatched entry has `models`: the model each attempt ran with, in order,
  for example `["haiku", "sonnet"]`.
- Routing applies to the claude preset only. A builder `command` carries no model,
  so it ignores `small_model` and `small_loc`, and its entries have no `models`.
- Without `small_model`, nothing changes.
- The size limit moves with the small model's record in `.ia/costs.json`. With at
  least 5 recorded runs of `small_model` and at least 80% passed, a leaf up to twice
  `small_loc` (at most 120) starts on it. Under 50% passed, only leaves up to half of
  `small_loc` do. With fewer than 5 runs, or between 50% and 80%, `small_loc` is kept.
  A failed small attempt is still retried with `model`.
- `dispatch_invention` and `invent` report the limit they used as
  `small_loc_used: { limit, reason }`; the reason names the runs and passes it rests on.
- When `small_model` is set, the planning brief has a "Small leaves" section. It tells
  the planner the small-leaf size (`small_loc`, or 40 when unset) and asks it to split a
  leaf that would land just above that size into leaves at or below it. Without
  `small_model` the section is absent.
- Test files in a decision's planned `files` are submitted as tests, not as
  implementation. The leaf's size, import audit and checks count only its source files.
  Planned tests merge with the test files IA resolves for the leaf.

## Cheaper planning

Planning is often most of the cost: every planner run is a read-only claude session
that reads files and repeats its context each turn. Deep nodes are small decisions,
so the planner can use a smaller model for them:

```json
{
  "planner": {
    "preset": "claude",
    "model": "opus",
    "small_model": "haiku",
    "small_depth": 3
  }
}
```

- Depth counts from the root as 1. Node `1` has depth 1, `1.2` depth 2, `1.2.1` depth 3.
- A node at `small_depth` (1 to 16, default 3 when unset) or deeper is planned with
  `small_model`. Shallower nodes use `model`.
- A refused answer is retried with the small model, up to `attempts`. If all of
  those are refused, IA makes one more attempt with `model`. That extra attempt
  counts in the entry's `attempts`, so a deep node with `attempts: 2` can show 3.
- Each `planned` entry has `model`: the model of the attempt that decided the node,
  or of the last attempt when the node stayed undecided.
- Routing applies to the claude preset only. A planner `command` carries no model,
  so it ignores `small_model` and `small_depth`, and its entries have no `model`.
- Without `small_model`, nothing changes.
- The planner keeps a record per model too. `.ia/costs.json` has `planner_by_model`:
  for each planner model, `usd`, `runs` and `decided`, the number of nodes that model's
  deciding (or last) attempt decided. Files written before v16 have no such entries and
  still parse.
- `small_depth` moves with that record. With at least 5 recorded runs of the planner's
  `small_model` and at least 90% decided, it plans one level shallower than `small_depth`,
  never the root. Under 60% decided, it starts one level deeper (at most 16). With fewer
  than 5 runs, or in between, `small_depth` is kept.
- `plan_invention` and `invent` report the depth they used as
  `small_depth_used: { depth, reason }`.

## What the planning brief contains

`plan-invention` writes `.ia/briefs/plan-<id>.md` for each node that needs knowledge
or a decision, in pre-order. The brief holds:

- the node's goal, its parent's glue and its sibling;
- the rules: a binary split, leaves of at most 120 lines, existing software first,
  with the node's prior-art candidates;
- the answer shape: knowledge (what it is, what it does, how it works, sources) and
  one decision (`split`, `buildable`, existing, `atomic_fact` or `blocked`).

The brief of a dispatched builder is different: it says IA submits the build, names
the planned files and the expected test file, and does not mention the MCP submit tool.

## How validation keeps the tree sound

The planner proposes; IA decides whether it holds. Each answer is parsed against the
decision schema, the knowledge goes through `record-invention-knowledge`, and the
decision through `decide-invention-node`. Every rule applies, including the 120-line
limit, ordered `depends_on`, and the evidence checks. A refusal is appended to the
brief as an attempt note with its reason, and the planner runs again, up to
`attempts`. A node whose attempts all fail stays undecided and appears in `planned`
with `decided: null` and the reason.

A long answer need not fit in the 4000-character output tail: the planner may write
it to `.ia/briefs/plan-<id>.answer.json`, which IA reads instead.

## Parallel planning

`planner.concurrency` (1 to 3, default 1) sets how many open nodes IA plans at
once. `configure-invention` echoes it.

- IA takes nodes from the pre-order frontier: every node that needs knowledge or
  a decision and whose parent is decided. When a worker finishes, the freed slot
  is filled from the reloaded frontier, so a split decided by one worker opens its
  children for the next.
- Siblings are planned independently. A brief carries the parent's glue and the
  sibling's title and goal, as before. A sibling's decision is not waited for.
- Ledger commits go through the workspace queue one at a time, so every decision
  passes the same checks as with concurrency 1.
- `planned` lists the nodes in the order they were decided, which can differ from
  pre-order when concurrency is above 1. Progress events count across all workers.

With concurrency 1 the order is the pre-order of v9.

## Spend and budget

The claude planner and builder read `total_cost_usd` and the token usage from
claude's JSON output and write the cost beside the brief:
`.ia/briefs/plan-<id>.cost.json` for a planner run and `.ia/briefs/<node>.cost.json`
for a builder attempt. A cost file holds `{ "usd", "runs", "input_tokens",
"output_tokens" }`; `input_tokens` includes the cache tokens. IA reads and removes
each file right after its run, and adds it to the node's `spend`.

The results of `plan_invention`, `dispatch_invention` and `invent` carry
`spend: { usd, runs, input_tokens, output_tokens }` for that call. Each row of
`planned` and `dispatched` has its own `spend`. A command preset that is not claude
writes no cost file, so it counts as no spend.

The `invent` result also has `spend_by_kind: { planner, builder }`, each in the same
shape as `spend`. The two add up to `spend`, so you can see what planning cost
without adding up the entries.

`.ia/costs.json` also keeps `planner_by_model` (`usd`, `runs` and `decided` per planner
model, see [Cheaper planning](#cheaper-planning)). The builder's `passed` count feeds
`small_loc_used`, and the planner's `decided` count feeds `small_depth_used`, so the
estimate and the routing read the same record.

A dispatched entry of a claude builder has `spend_by_model`: the cost of its
attempts per model, for example `{ "haiku": {...}, "sonnet": {...} }`.

`.ia/costs.json` also keeps a `passed` count per model in `builder_by_model`, beside
`usd` and `runs`: the number of runs whose leaf passed. Files written before v15 have
no `passed` and still parse. When the builder's `small_model` ran at least once, the
`invent` result has `small_model_passes: { model, passed, runs }` for that run.

### A dollar cap per run

`max_run_usd` on the planner or the builder (positive, up to 1000, unset by default)
caps one run. IA passes it to claude as `--max-budget-usd`. The wrappers take the
same cap as `--max-budget-usd <n>`. A run that reaches its cap without an answer
counts like any other run that gave none: a refusal for the planner, a failed attempt
for the builder, so the usual retries apply. The wrappers print one line for it, such
as "claude stopped at the $1.00 per-run cap before answering; raise planner.max_run_usd
to allow more.", and IA's limitation says the same. No limitation carries more than 400
characters of a run's output. The cap is per run. `--max-usd` is still
the budget for the whole call.

`ia invent --max-usd <n>` (`max_usd` on the request) sets a budget. IA passes the
remaining budget into each plan and dispatch call. Before a planner or builder run
starts, IA estimates what it will cost, and it starts the run only if the spend
plus the estimate stays within the budget:

- The estimate is the mean cost of the earlier runs of the same kind (planner or
  builder) in the call. Before the first run of a kind in the call, `invent` passes
  the mean from the whole run, if it has one.
- IA remembers costs between runs in `.ia/costs.json`: the total dollars and the run
  count for each kind. It is updated when an `invent` run finishes, also after a
  budget stop or a cancel. A run uses the remembered mean as the estimate only before
  its own first run of a kind, so a small budget can refuse a run it cannot afford.
  Builder totals are also kept per model, under `builder_by_model`. A file written
  before v13 has no such entries and still parses.
  A missing file is no history. A corrupt
  file adds one limitation and is replaced.
- The builder estimate uses the model the next run would use. With a `small_model`,
  when every leaf waiting to be built would run small on its first attempt, that is
  the small model; with any larger leaf, or without a small model, it is `model`, so
  a mixed batch is priced at the dearer model. The estimate is that model's mean,
  from this call or else from `.ia/costs.json`, and falls back to the builder's mean
  over all models when the model has none yet. The planner estimate stays per kind.
- Every run in flight counts at the estimate, so parallel runs cannot add up past
  the budget. With no estimate yet, a run starts while the spend is under the budget.
- A run whose estimate would cross the budget does not start. Runs already in
  flight finish. Their real cost can still differ from the estimate, so the spend
  can end a little over the budget.

The run stops with one of two limitations. The first is when the spend itself has
reached the budget:

```text
The claude spend reached $5.12 of the $5.00 budget, so IA stopped.
```

The second is when a round makes no progress and every kind of run that still has
work (nodes to plan, leaves to build) would, at its estimate, cross the budget. A
kind with nothing to do does not count, however cheap its runs are:

```text
The next claude run would cost about $0.45, and the spend is $4.80 of the $5.00 budget, so IA stopped.
```

Raise `--max-usd` and rerun to continue; the ledger is the state.

## Empty workspaces

Runner detection needs a project file. In an empty workspace there is none, so
`--runner node|python|c|kernel|kernel64` (`runner` on the request) writes one when the workspace has
no detected or configured test runner:

- `node` writes `package.json` with the directory's name, `"private": true`,
  `"type": "module"` and `"scripts": { "test": "node --test" }`.
- `python` writes `pyproject.toml` with a `[project]` table (name and version
  `0.0.0`) and `[tool.pytest.ini_options]` with `testpaths = ["."]`.

- `c` writes a `Makefile`, `tests/check.h` and `.gitignore`. See [C workspaces](#c-workspaces).

IA writes the file once and never overwrites it. If it exists, IA leaves it as it is.

Without `--runner`, when nothing is detected and no test runner is configured,
`invent` refuses before planning. The message names `--runner node|python|c|kernel|kernel64` and
`configure-invention`.

## Test commands for the node runner

A leaf's `test_command` for `node --test` must list the test files or quote a glob,
such as `node --test test/a.test.js` or `node --test "test/**/*.test.js"`. On Node 24
a directory argument such as `test/` runs as a module and finds no tests, so IA
refuses a decision whose command has an argument that ends in `/` or names an existing
directory. The refusal says to list the files or quote a glob, and the planner brief's
Workspace section says the same. Other runners are unchanged.

## Cleanup after failed attempts

At any builder concurrency, dispatch compares the workspace with the listing
before the first attempt. After the final failure it can remove only new files
at exact planned paths or implied boot inputs whose contents still match the
last attempt. It protects pre-existing files, recorded builds and other nodes'
claims. A leaf that passes keeps its files.

For example, a plan for `src/count.ts` gives IA no claim on `src/notes.ts`.
Check the dispatched row and last attempt log for `removed` and `unattributed`.
IA leaves unattributed files in place, including files whose contents changed
or could not be verified. The result's `removed` lists all removals.

The builder brief names one test path, the one IA expects, and tells the builder
not to write the tests anywhere else.

## When a run cannot start

A planner or builder run can end with no claude result at all: the command is missing,
the wrapper fails before claude runs, or claude exits before it answers. That is not a
refusal. IA stops the run at once with a limitation that names the error, for example
"Node 1.2: the planner could not start (...), so IA stopped; fix it and rerun." The node
stays open and no attempt is counted against it. Fix the command and rerun `ia invent`;
it continues from that node. Planned and dispatched entries for such a node carry
`not_started: true`. A run that claude answered, even with an error, is not in this case.

## Resume

Rerunning `ia invent` in the same workspace continues from its ledger. It keeps recorded decisions and builds and picks up at open nodes after a stop, cancellation or round limit. Raise `--rounds` or `--max-nodes` to give it more room. If files changed in a workspace already recorded as complete, use `reverify-invention` to rebuild stale nodes. If requirements or evidence changed, review the affected decisions before reusing their builds.

## Replanning a failed leaf

A planner can decide a leaf that cannot be built: a tool version that is not
installed, a package that does not resolve, or a unit its builder cannot make pass.
When a leaf this run planned fails to build, `invent` reopens it and plans it again
in the next round. The new planning brief has a "The last decision failed" section
with the build's reason, such as `wc --version printed "wc (uutils coreutils)
0.10.0", which lacks 9.7`, so the planner can fix the decision or choose another.

IA replans one node at most twice, and never in the last round, because no round
would be left to plan it again. It does not reopen nodes that an earlier run or a
person decided. A node that others depend on cannot reopen, and its limitation says
so.

The brief helps the planner avoid the first failure. It names the workspace's test
runner command, so the plan uses a language that runner can test. A tool on `PATH`
that matches the node is listed with the version its `--version` prints, and the
brief tells the planner to copy that version exactly, because the pin checks that
text.

## Progress and limits

With `--progress`, IA writes JSON events (`{ at, operation, event, node_id?, done, total }`)
to stderr: `round`, `planning`, `building`, `replanning` and `verified`. The final result stays on
stdout. MCP clients that pass a progress token get `notifications/progress` from
`plan_invention`, `dispatch_invention` and the other long tools.

The run stops, with `limitations` that name the cause and each stuck node's last
refusal, when:

- the rounds ran out before the invention was complete;
- a round decided no node, built no leaf and reopened no failed leaf;
- the run was cancelled;
- `--max-nodes` was reached;
- the `--max-usd` budget was spent.

The glue step counts a node as progress only when it became complete in this
round. Rebuilding a node that was already complete, or that stays stale, is not
progress.

## End-to-end and differential tests

A pipeline such as a compiler can pass every stage's own tests and still produce a
wrong program. Two things cover that.

`ia invention-diff` runs a subject command and an oracle command on each file of a
corpus and compares exit codes and stdout. Both are JSON argv arrays, with no shell.
For a compiler, the oracle is an interpreter for the same language:

```text
ia invention-diff \
  --subject '["node","dist/compile-and-run.mjs"]' \
  --oracle '["node","oracle/interpret.mjs"]' \
  --corpus "corpus/*.txt"
```

It prints `N of N cases match` and exits 0, or prints up to five mismatches (the file, both
outputs cut to 400 characters and the first differing line) and exits 1. A corpus that
matches no file is a failure. A leaf or split can use the command as its `test_command`.

A split whose parts run one after another as stages should set integration `"tests"` and
carry an end-to-end test, ideally a differential one. The planning brief says so and names the exact invention-diff command for this machine. Plan and
invent also report each split near the root whose second part depends on its first and
that has no end-to-end test, in `limitations`. Fix it with the `integration` decide kind.

## Whole-suite results and delivery

- After replanning, `invent` can remove superseded paths that no node claims.
  It protects files present before `invent` and skips paths the failed dispatch
  already removed or marked `unattributed`. The result lists removals in `removed`.
- When the ledger phase is `complete` and a workspace runner is configured, `invent` can run the whole suite. A failing run leaves the ledger phase intact and adds a limitation that identifies the failure. Look for a passing `whole_suite` result when the suite is required.
- The harness checks the original product acceptance criteria and decides whether the result is ready to deliver. Keep the evidence from those checks with the build results.
- A split with no integration test is not reported as an end-to-end gap when it, or an
  ancestor split with integration `"tests"`, has a test command that runs `invention-diff`,
  or when a leaf of its second part that depends on its first plans its own end-to-end test
  (a test file named `e2e`, `end_to_end` or `integration`, or a test command running `invention-diff`).

## C workspaces

`ia invent --runner c` writes a small C project when the workspace has no test runner:

- A `Makefile` whose `test` target builds and runs each `tests/test_*.c` against the
  sources in `src/`. It compiles C11 with `-Wall -Wextra -Werror` and needs no libraries.
- `tests/check.h`, a tiny header with `CHECK(cond)`. A test includes it and has its own
  `main` that returns 0.
- A leaf is `src/<name>.c` with `src/<name>.h`, tested by `tests/test_<name>.c`.
- `make test` runs every test. `make test tests/test_x.c` or `make test TESTS=tests/test_x.c`
  runs one. IA appends discovered test files in the first form.

`configure-invention` with `detect: true` maps a `Makefile` to `make test`. IA reads
quoted `#include "..."` lines as import edges, so build order and the undeclared-dependency
check work for C. Mutation checks use the usual operators plus `return 0;` for a removed
value. The planning brief states these conventions when the runner is `make test`.

## Kernel workspaces

`ia invent --runner kernel` writes a freestanding i386 kernel project that boots under QEMU:

- The C project above: `make test` runs host unit tests of `src/*.c` (never `arch/`, and
  never `src/kmain.c`) from `tests/test_*.c`.
- `arch/boot.S` (multiboot header, 16 KiB stack, `_start` calling `kmain`), `arch/linker.ld`
  (load at 1 MiB), `arch/io.h` (`outb`, `inb`, `outl`) and `arch/qemu_exit.h`
  (`qemu_exit(code)`, a write to port 0xf4).
- `make boot` builds `arch/*.S`, `arch/*.c` and `src/*.c` with `gcc -m32 -ffreestanding`,
  boots the kernel with `qemu-system-i386`, and compares the COM1 output with
  `tests/boot_kernel.expect`. The real `kmain` lives in `src/kmain.c`.
- `make boot TEST=<name>` links `tests/boot_<name>.c`, which defines its own `kmain`, in place
  of `src/kmain.c`, and compares with `tests/boot_<name>.expect`.
- A run passes when QEMU exits with status 1 (the kernel called `qemu_exit(0)`) and every line
  of the expect file appears in the serial output in order. A hang ends at `BOOT_TIMEOUT`
  (default 20 seconds). On failure the serial output and the first missing line print to stderr.

A Makefile with a `boot:` target is detected as a kernel workspace running `make test`. The
claude builder preset may run `make boot`. It needs `qemu-system-i386`, `gcc` with `-m32`, `ld` and `make`.

For x86-64, choose `--runner kernel64`. Both kernel runners provide
`make test` and `make boot`. A named boot test pairs
`tests/boot_<name>.c` with `tests/boot_<name>.expect`.
`tests/boot_<name>.qemu` supplies optional emulator arguments.
Frame checks and `DEBUG=1` use the boot harness configured by `.rea-boot.mk`
or `REA_BOOT`. See the [CLI helpers](invent-anything.md#cli-helpers-for-tests-and-review)
for inspecting frames and building guest archives.

## The MCP tool

`plan_invention` is the MCP planning step. Without `apply` it lists the nodes it would plan and the planner command.
With `apply: true` it plans up to `max_nodes` nodes, or the `node_ids` you name.
`ia plan-invention '{"workspace":"...","apply":true}' --progress` runs it from the CLI.
In the guided workflow it is an optional step: configure a planner and run
`plan_invention`, or decide the nodes yourself.

## Example run

This is an illustration, not recorded output; the counts and ids vary.

```text
$ ia invent "wc: count lines, words and bytes" --goal "..." --workspace /work/wc --progress
{"operation":"invent","event":"round","done":1,"total":6,...}
{"operation":"plan_invention","event":"planned","node_id":"1","done":1,"total":1,...}
{"operation":"plan_invention","event":"refused","node_id":"1.2","done":3,"total":4,...}
{"operation":"plan_invention","event":"planned","node_id":"1.2","done":4,"total":4,...}
{"operation":"invent","event":"building","done":3,"total":3,...}
{"operation":"invent","event":"verified","done":1,"total":1,...}
```

The refusal of node `1.2` was a leaf estimated above 120 lines; the retry split it.
The result has `phase: "complete"`, `verification.ok: true` and an empty `limitations`.
