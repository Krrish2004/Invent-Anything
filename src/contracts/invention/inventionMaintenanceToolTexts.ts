import type { ToolContract } from "../toolContractTypes.js";

type ToolTexts = Pick<ToolContract, "description" | "examples">;

const workspace = "/work/ia-demo";

/** Description and examples of the `extend_invention_tree` tool. */
export const EXTEND_INVENTION_TREE_TEXT = {
  description:
    "Place new workspace files into an existing tree instead of re-planning it by hand. " +
    "Give 1 to 64 workspace-relative `files`; IA reads their imports and puts each file right after the latest node it imports from, or right before the earliest node that imports it. " +
    "It inserts a split there so the tree stays binary, renumbers node ids, and keeps builds and `depends_on`, so every dependency still points backwards in build order. " +
    "Without `apply` it changes nothing and returns the `placements` (file, anchor node, side, new leaf id, title, goal and `depends_on`); with `apply: true` it inserts them, and each insertion is logged as an insert event, so event replay reproduces it. " +
    "A preview also returns `would_refuse`, the refusals apply would meet. " +
    "Each new leaf is undecided: record its knowledge (gather_invention_knowledge with `source` helps), then decide it buildable. " +
    "Refuses a file that cannot be placed in build order (tree_order, naming the conflict), a file another node already owns (file_owned_elsewhere), an anchor that is the root (not_insertable) and an insertion that would pass the maximum depth (depth_limit). " +
    "Pass `expected_revision` when several builders share the workspace. " +
    "Returns the projection, with `placements`, `next` and `ready_to_build`.",
  examples: [
    {
      title: "Preview where two new files would go",
      input: {
        workspace,
        files: ["src/rateLimit/refill.ts", "src/rateLimit/metrics.ts"],
      },
    },
    {
      title: "Insert the placements into the tree",
      input: {
        workspace,
        files: ["src/rateLimit/refill.ts", "src/rateLimit/metrics.ts"],
        apply: true,
      },
    },
  ],
} as const satisfies ToolTexts;

/** Description and examples of the `reverify_invention` tool. */
export const REVERIFY_INVENTION_TEXT = {
  description:
    "Rebuild the stale nodes of an invention from their recorded builds. " +
    "A built node whose files changed is `stale`; this tool re-runs its recorded files and test command through the same checks as submit_invention_build, with no new input. " +
    "It picks nodes in build order among the stale nodes and the ready nodes that have a recorded build, so every unfinished upstream is rebuilt first and every pick is buildable; with the default `concurrency` of 1 it takes the earliest one at a time. " +
    "When `.ia/config.json` has `test_runner.batch`, a round takes up to 24 ready leaves (not just `concurrency`), and the leaves whose test commands share the runner run as one batched command, each leaf's result read from its report; a leaf the report lacks and every red check run on their own, at most `concurrency` at a time. " +
    "With batching, one run before the first round covers every pending leaf (nothing changes the workspace during reverify, so outcomes do not depend on build order), and exclusive leaves share one combined run with no report: it passes for all of them or they fall back to one run each. " +
    "`concurrency` (1 to 8) rebuilds nodes that do not depend on each other at the same time, in waves; above 1 the red checks run in temporary sandbox copies of the workspace. " +
    "A colocated test of a leaf's file (`x.test.ts` beside `x.ts`) that exists now but is not among the leaf's test files joins the leaf: it is added to the recorded test files, the leaf is rebuilt as stale, and a test command made of the runner's command followed by the old test files is rewritten with the new list. " +
    "`include_unbuilt: true` also builds never-built nodes whose tests IA can discover (colocated tests and test files that import them, run with the `.ia/config.json` test runner). " +
    "It stops when nothing is left, when a rebuild fails or is refused, or when `limit` rebuilds were made (1 to 500, default 50); a stop for a failure is explained in `limitations`. " +
    "`keep_going: true` instead sets a failed node and everything that depends on it aside and keeps rebuilding the rest; every failure is listed in `limitations`. " +
    "`changed_since` (a git ref such as `HEAD~3`) limits the call to the leaves whose build or test files differ from that ref in the working tree, uncommitted and untracked files included; `node_ids` adds named nodes (a union), and an empty selection returns an ordinary result with a note. " +
    "With `require_red: true`, each rebuilt node's test command must finish with a nonzero exit code against empty stubs. A pass gives tests_not_red. A timeout cannot establish red. `timeout_ms` bounds each test command (default 300000). " +
    "The recorded test commands run in the workspace with no shell and with the user's permissions: this is not a sandbox, so run it only where you would run those commands yourself. " +
    "The CLI command takes `--progress` and then prints one JSON event per line to stderr (`{ at, operation, event, node_id?, done, total }`); the final result on stdout is unchanged, and MCP progress notifications are not sent. " +
    "Refuses a missing ledger. " +
    "Returns the projection, with `rebuilt` (each node and whether it passed), `remaining` (nodes still to rebuild), `limitations`, `next` and `ready_to_build`.",
  examples: [
    {
      title: "Rebuild everything the last change made stale",
      input: { workspace },
    },
    {
      title: "Rebuild at most five nodes, each proven red first",
      input: { workspace, limit: 5, require_red: true, timeout_ms: 120000 },
    },
    {
      title: "Build everything in parallel waves, including unbuilt nodes",
      input: { workspace, concurrency: 4, include_unbuilt: true },
    },
    {
      title: "Build every node that does not depend on a failure",
      input: { workspace, include_unbuilt: true, keep_going: true },
    },
  ],
} as const satisfies ToolTexts;

/** Description and examples of the `survey_invention_tests` tool. */
export const SURVEY_INVENTION_TESTS_TEXT = {
  description:
    "Run the mutation check across built leaves to find tests that pass too easily. " +
    "For every built buildable leaf, or only the `node_ids` you name, IA mutates the node's recorded implementation files one small change at a time (flipped comparisons, swapped && and ||, flipped booleans, integer literals plus one, a removed call statement, a negated `if` or `while` condition, and a returned value replaced by the language's empty value) and runs its recorded test command per mutant. " +
    "Before any mutant, it runs each node's recorded tests on the unmodified files: a node whose tests already fail gets no score, `weak: true` and a line in `limitations` saying to rebuild it, since a failing test would otherwise count every mutant as killed. " +
    "`changed_since` (a git ref such as `HEAD~3`) selects the leaves whose build or test files differ from that ref in the working tree, uncommitted and untracked files included; with `node_ids` the two are a union, and an empty selection returns an ordinary result with a note, while an unknown ref is refused. " +
    "`ignore` lists mutants you judge equivalent (`{ file, line, operator, column?, reason }`, up to 64; without `column` the entry covers every site of that operator on the line): they leave the score. " +
    "`max_mutants` limits the mutants per node (1 to 20, default 6) and `min_score` is the smallest killed/mutants ratio that is not weak (0 to 1, default 0.6). " +
    "It returns a `survey` row per node with mutants, killed, score and `weak`, and for each weak node a Markdown brief in `briefs` listing every surviving mutant, its source line, its column, the original and replacement text and the kind of test that would catch it: pass the brief to a builder and rebuild with submit_invention_build. " +
    "A brief names the colocated test file for each file with survivors; a new test file there joins the leaf on the next reverify_invention. " +
    "The mutants are applied to the workspace files and the originals are always restored; with `isolate: true` they are applied to a temporary copy of the workspace instead, so parallel builders can survey while the workspace stays untouched. The copy goes on disk in `REA_IA_SANDBOX_DIR` (default `~/.cache/ia/sandboxes`), leaves out untracked files over 8 MiB, is refused above 2 GiB, and copies older than 12 hours left by runs that died are removed. " +
    "The survey journals each node's row to `.ia/survey.jsonl` as soon as the node finishes; with `resume: true` it skips the nodes the journal already holds for their current build, so an interrupted survey continues where it stopped. " +
    "`concurrency` (1 to 3, default 1) surveys nodes in parallel, each worker in its own sandbox copy, and above 1 requires `isolate: true`. " +
    "The baseline run of the unmutated tests comes first for every node. " +
    "A node whose mutation staging or baseline run fails or throws gets no score, `weak: true` and a line in `limitations`, and the survey continues with the other nodes. " +
    "The CLI command takes `--progress` and then prints one JSON event per line to stderr (`{ at, operation, event, node_id?, done, total }`); the final result on stdout is unchanged, and MCP progress notifications are not sent. " +
    "The test commands run with no shell and with the user's permissions: this is not a sandbox. " +
    "Refuses a node that does not exist (unknown_node) or has no passing build. " +
    "Returns the projection, with `survey`, `briefs`, `next` and `ready_to_build`.",
  examples: [
    {
      title: "Survey every built leaf in an isolated copy",
      input: { workspace, isolate: true },
    },
    {
      title: "Resume an interrupted survey, three nodes at a time",
      input: { workspace, isolate: true, resume: true, concurrency: 3 },
    },
    {
      title: "Survey two nodes with a stricter score",
      input: {
        workspace,
        node_ids: ["1.1", "1.2"],
        min_score: 0.8,
        max_mutants: 10,
      },
    },
  ],
} as const satisfies ToolTexts;

/** Description and examples of the `verify_invention` tool. */
export const VERIFY_INVENTION_TEXT = {
  description:
    "Check an invention fast, without running any tests unless `whole_suite` is set. The optional completeness check writes reviewer artifacts. " +
    "It checks that the ledger loads, that every built file still matches its recorded digest, and that the event log replays to the ledger exactly (a workspace without an event log passes that check). " +
    "A file that changed is reported as a problem and marks its node stale. " +
    "Missing `refs/` citations and digest mismatches appear as advisory `reference_limitations`. " +
    "Files under the workspace's source and test folders that no node owns, test files included, are listed in `verification.unowned_files`. " +
    "With `whole_suite: true` it also runs the workspace's test runner once over everything (the only case where it runs tests); a failing run is a problem that quotes the lines naming the failing tests, and the result carries `whole_suite` with the exit code and the output tail. " +
    "With `completeness: true`, a complete invention with an enabled reviewer in `.ia/config.json` gets one completeness check. The reviewer maps up to 40 requirement sentences of the root goal to nodes and tests and can incur a charge with the Claude preset. IA writes `.ia/briefs/critic.md` and saves the accepted map as `.ia/briefs/critic-map.md`. The result reports `completeness.requirements` and `completeness.uncovered`, lists uncovered requirements and the count left unchecked in `limitations`, and points to extend_invention_tree when coverage is missing. " +
    'With `report: "junit"` the result also has a `junit` string, a JUnit XML report with one test case per check, for CI to publish. ' +
    "Returns the projection, with `verification` holding `ok` and the list of `problems`, `verdict`, `next` and `ready_to_build`; `ok` is false exactly when there are problems, and an unfinished invention is not a problem by itself. " +
    "The CLI command exits non-zero when `ok` is false and still prints the result, so CI can gate on it in seconds. " +
    "Refuses a missing ledger.",
  examples: [
    {
      title: "Verify before calling the invention finished",
      input: { workspace },
    },
    {
      title: "Verify for CI with a JUnit report",
      input: { workspace, report: "junit" },
    },
    {
      title: "Verify and check goal requirements with the completeness critic",
      input: { workspace, completeness: true },
    },
  ],
} as const satisfies ToolTexts;
