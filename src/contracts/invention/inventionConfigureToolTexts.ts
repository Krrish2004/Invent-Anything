import type { ToolContract } from "../toolContractTypes.js";

type ToolTexts = Pick<ToolContract, "description" | "examples">;

const workspace = "/work/ia-demo";

/** Description and examples of the `configure_invention` tool. */
export const CONFIGURE_INVENTION_TEXT = {
  description:
    "Write the workspace's IA configuration, `.ia/config.json`, with its test runner, before or after any invention exists. " +
    "An explicit `test_runner` (`command`, optional `focused_command` and `focused_pattern`) always wins over detection. " +
    "`exclusive` marks runner commands that cannot run beside each other (`focused` for the focused command, `all` for every runner command), for example a runner that takes a lock; IA then runs those builds one at a time, even at a higher `concurrency`. " +
    "With `detect: true`, IA infers the runner from the workspace: a package.json whose dev dependencies include vitest gives `npx vitest run`, and jest gives `npx jest`; otherwise a `test` script gives `npm test --`; pytest markers (pyproject.toml, pytest.ini or setup.cfg) give `python -m pytest`; go.mod gives `go test`; Cargo.toml gives `cargo test`; and a Makefile gives `make test`. " +
    "`test_runner.batch` (`args` that may contain the `{report}` placeholder for the report path, `format`: `vitest-json`, `jest-json` or `junit`, and an optional `command` that replaces the runner command for the batched run only, for a per-leaf runner that is a wrapper script) lets reverify_invention run one command for a whole round of leaves. " +
    "`builder` (`command` or `preset`, exactly one of the two: `preset: \"claude\"` with an optional `model` (default sonnet) runs the user's installed Claude Code through `ia invention-builder`; `small_model` (optional) is the model the first attempt of a small leaf runs with, a leaf being small when its estimated_loc is at most `small_loc` (1 to 120, default 40), and a failed small-model attempt is retried with `model`; routing applies to the claude preset only, an explicit `command` ignores it; `max_run_usd` (positive dollar cap for one run, passed to claude as `--max-budget-usd`), `concurrency` 1 to 3, `timeout_ms`, `attempts` 1 to 3) is the command dispatch_invention runs on each leaf's brief, `planner` (`command` or `preset`, exactly one of the two: `preset: \"claude\"` with an optional `model` (default opus) runs the user's installed Claude Code read-only through `ia invention-planner`; `concurrency` 1 to 3 plans that many open nodes at once, default 1; `small_model` (optional) plans a node whose id has at least `small_depth` parts (1 to 16, default 3, the root counting as 1) with that model first, retrying once with `model` if refused; `small_loc` and `small_depth` adapt to the recorded history in `.ia/costs.json` (results report `small_loc_used` and `small_depth_used`); `max_run_usd` caps one run in dollars; `timeout_ms`, `attempts` 1 to 3) is the command plan_invention runs on each node's planning brief, and `registries` (`npm`, `pypi`, `crates`, `github`) names the remote registries gather_invention_knowledge may search for prior art. " +
    '`reviewer` (`command`, 1 to 64 words, or `preset: "claude"`) selects the reviewer. The Claude preset uses `ia invention-reviewer` and accepts a `model` (default opus) and `max_run_usd` (up to 1000, unset by default). Choose leaf reviews with `lenses` (default contract, interfaces and coverage; facts is also available; an empty list disables leaf review), `concurrency` (1 to 3, default 1), `timeout_ms` (1000 to 3600000, default 600000), and optional filters `min_loc` (1 to 120) and `max_depth` (0 to 24). Set `completeness` to false to disable the critic. ' +
    "Configure merges the fields you give into the existing config and keeps the rest. " +
    "Detection only proposes a runner; the caller may override it with `test_runner`. " +
    "Without `apply` (the default) it writes nothing and previews the config; with `apply: true` it writes `.ia/config.json`. " +
    "It needs no ledger, so run it first on a fresh repository, then adopt_invention. " +
    "It runs no process and never starts a test. " +
    "Returns `config` (the config written or previewed) and `reasons` (why each setting was chosen); it returns no projection.",
  examples: [
    {
      title: "Preview the runner IA detects for this workspace",
      input: { workspace, detect: true },
    },
    {
      title: "Write the detected runner to .ia/config.json",
      input: { workspace, detect: true, apply: true },
    },
    {
      title: "Add a batch report, a builder and registries to the config",
      input: {
        workspace,
        apply: true,
        test_runner: {
          command: ["npx", "vitest", "run"],
          batch: {
            args: ["--reporter=json", "--outputFile={report}"],
            format: "vitest-json",
          },
        },
        builder: { command: ["my-builder", "--brief"], concurrency: 2 },
        registries: ["npm"],
      },
    },
    {
      title: "Use the claude builder preset",
      input: {
        workspace,
        apply: true,
        builder: { preset: "claude", model: "sonnet", attempts: 2 },
      },
    },
    {
      title: "Use the claude planner and builder presets",
      input: {
        workspace,
        apply: true,
        planner: { preset: "claude", attempts: 2 },
        builder: { preset: "claude" },
      },
    },
    {
      title: "Write an explicit runner that wins over detection",
      input: {
        workspace,
        detect: true,
        apply: true,
        test_runner: {
          command: ["npx", "vitest", "run"],
          focused_command: ["npx", "vitest", "run", "--changed"],
          focused_pattern: "\\.test\\.ts$",
        },
      },
    },
  ],
} as const satisfies ToolTexts;

/** Description and examples of the `tidy_invention_tree` tool. */
export const TIDY_INVENTION_TREE_TEXT = {
  description:
    'Switch every glue-free split to `integration: "none"` in one logged batch, instead of one decide_invention_node call per split. ' +
    "A split is glue-free when it has no build files and no integration setting yet; once switched it completes with its children and needs no build, as an `integration` decision does. " +
    "Without `apply` (the default) it changes nothing and returns the list of splits it would switch; with `apply: true` it switches them all, and each switch is logged as an event, so event replay reproduces it. " +
    "Splits that already have glue or an integration setting are left alone, so a second run finds nothing to do. " +
    "Pass `expected_revision` when several builders share the workspace. " +
    "Refuses a missing ledger. " +
    "A preview also returns `would_refuse`, the refusals apply would meet. " +
    "Returns the projection, with the splits previewed or switched, `next` and `ready_to_build`.",
  examples: [
    {
      title: "Preview the glue-free splits",
      input: { workspace },
    },
    {
      title: "Switch every glue-free split in one batch",
      input: { workspace, apply: true },
    },
  ],
} as const satisfies ToolTexts;
