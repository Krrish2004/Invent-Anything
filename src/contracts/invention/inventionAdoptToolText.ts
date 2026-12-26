import type { ToolContract } from "../toolContractTypes.js";

const workspace = "/work/ia-demo";

/** Description and examples of the `adopt_invention` tool. */
export const ADOPT_INVENTION_TEXT = {
  description:
    "Adopt files that already exist into an invention tree in one call, with no driver script. " +
    "Give 1 to 512 workspace-relative `files`. When the workspace has no invention yet, adopt bootstraps one from nothing: it starts an invention (named by `name`, else the workspace directory's name, with the optional `goal`), lays the files out with the dependency layout as one tree in build order, gathers each leaf's knowledge and decides it from source, and builds; when `.ia/config.json` has no test runner it detects one, as configure_invention with `detect: true` does, and writes it. An existing invention is extended instead. IA places them as extend_invention_tree does (each right after the latest node it imports from or before the earliest node that imports it, with the importers' dependencies included), then for each new leaf it gathers knowledge from the source, as gather_invention_knowledge with `source` does, and decides the leaf buildable from the source: its interface from the file's exports, its estimated size from the measured non-blank lines capped at 120 under the spill rule, `depends_on` from the placement, its planned files, and a test plan naming the tests IA discovered (the colocated tests of the file plus every test file that imports it). " +
    'Splits that placement inserts are `integration: "none"`, so they complete with their children and need no build. ' +
    'Every external import (an npm, PyPI, crates or Go package the files use) is recorded as a pinned existing leaf in an "Existing software" subtree, and the importing leaves depend on it; the result carries a `bill_of_materials` of them. ' +
    "Without `apply` (the default) it writes nothing and returns the `placements`, the `adopted` rows with the discovered tests and `would_refuse`, the refusals apply would meet; with `apply: true` it writes the tree. " +
    "Unless `build: false` (which stops after deciding, so the leaves are ready to build), it then builds and reverifies the new leaves until the tree is complete, a build fails or a round makes no progress: each leaf's tests run with the test runner declared in `.ia/config.json` (its `test_runner.command`, or `focused_command` when a path matches `focused_pattern`) plus the discovered test paths. " +
    "`concurrency` (1 to 8, default 1) builds independent nodes at the same time. With `require_red: true`, each leaf's test command must finish with a nonzero exit code against empty stubs. A pass gives tests_not_red. A timeout cannot establish red. " +
    "The test commands run in the workspace with no shell and with the user's permissions: this is not a sandbox, so run it only where you would run those commands yourself. " +
    "The CLI command takes `--progress` and then prints one JSON event per line to stderr (`{ at, operation, event, node_id?, done, total }`); the final result on stdout is unchanged, and MCP progress notifications are not sent. " +
    "Refuses what extend refuses (tree_order, file_owned_elsewhere, not_insertable, depth_limit), and a server that cannot read sources or list tests. " +
    "A failed step is reported in `limitations` with the leaf it stopped at. " +
    "Pass `expected_revision` when several builders share the workspace. " +
    "Returns the projection, with `placements`, `adopted`, `rebuilt`, `remaining`, `limitations`, `next` and `ready_to_build`.",
  examples: [
    {
      title: "Preview how two existing files would be adopted",
      input: {
        workspace,
        files: ["src/rateLimit/refill.ts", "src/rateLimit/metrics.ts"],
      },
    },
    {
      title: "Bootstrap an invention from nothing and build it",
      input: {
        workspace,
        name: "rate-limit",
        goal: "Limit request rates with a token bucket.",
        files: ["src/rateLimit/refill.ts", "src/rateLimit/metrics.ts"],
        apply: true,
        concurrency: 4,
      },
    },
    {
      title: "Adopt a file and stop after deciding",
      input: {
        workspace,
        files: ["src/rateLimit/refill.ts"],
        apply: true,
        build: false,
      },
    },
    {
      title: "Adopt and build in parallel, each leaf proven red",
      input: {
        workspace,
        files: ["src/rateLimit/refill.ts", "src/rateLimit/metrics.ts"],
        apply: true,
        concurrency: 4,
        require_red: true,
      },
    },
  ],
} as const satisfies Pick<ToolContract, "description" | "examples">;
