import type { ToolContract } from "../toolContractTypes.js";

const workspace = "/work/ia-demo";

/** Description and examples of the `plan_invention` tool. */
export const PLAN_INVENTION_TEXT = {
  description:
    "Plan the invention tree with the planner command the user configured: for each node that needs knowledge or a decision, in pre-order, run the planner on a planning brief and apply its answer. " +
    "It needs a `planner` in `.ia/config.json` (exactly one of `command` and `preset`, `concurrency` 1 to 3 (open nodes planned at once, default 1), `timeout_ms`, `attempts` 1 to 3, `max_run_usd` (dollar cap for one run, passed to claude as `--max-budget-usd`), and for the claude preset `small_model` and `small_depth` (default 3): a node whose id has at least `small_depth` parts is planned with `small_model` first and, if every attempt is refused, once more with `model`; set it with configure_invention) and is refused without one. " +
    "Without `apply` (the default) it changes nothing and previews the nodes it would plan (`planned`, each with the planner command in `reason`). " +
    "With `apply: true` it plans up to `max_nodes` (1 to 500, default 50) nodes, or only the `node_ids` you name, then stops. " +
    "The planning brief, written to `.ia/briefs/plan-<id>.md`, holds the node's goal, its parent's glue and its sibling, the rules (a binary split, leaves of at most 120 lines, existing software first, with the node's prior-art candidates) and the answer shape for the decision. " +
    "The planner answers with JSON: knowledge and one decision. " +
    "The brief includes recorded knowledge and up to 32 workspace files under `refs/` with their SHA-256 digests. Missing reference citations and digest mismatches appear in `reference_limitations` alongside the result. " +
    "IA validates every answer with its own rules: it records the knowledge through record_invention_knowledge and applies the decision through decide_invention_node, so every schema and tree rule applies; the planner cannot skip a check. " +
    "A refusal is appended to the brief as an attempt note with its reason and the planner runs again, up to `attempts`; a node whose attempts all fail is left undecided and reported with `decided: null` and the reason. A run that gives no claude result (the command is missing or exits before claude answers) is not a refusal: the entry carries `not_started: true`, no attempt is counted, the node stays open and the call stops with a limitation. " +
    "A long answer comes from a file: the planner may write it to `.ia/briefs/plan-<id>.answer.json`, which IA reads in place of the output tail (4000 characters). " +
    'With `preset: "claude"` (and optional `model`, default opus) the command is `ia invention-planner claude --model <m> <brief>`, which runs `claude -p` with `--output-format json` and a `--json-schema` generated from IA\'s own schemas, only the read-only tools Read, Glob and Grep and `--permission-mode default`; it never uses a flag that skips permissions. ' +
    "Safety: the planner command runs the user's own command with the user's permissions, in the workspace; this is not a sandbox, so configure only a command you would run yourself. The claude preset is read-only and has no permission bypass. " +
    "The CLI command takes `--progress` and then prints one JSON event per line to stderr; MCP clients that pass a progress token receive notifications/progress. " +
    'The planner is told that a split whose parts run as stages (a pipeline) should set integration "tests" with an end-to-end test; the `limitations` list each split near the root whose second part depends on its first and that has no end-to-end test, to be fixed with the integration decide kind; a split is not reported when it, or an ancestor split with integration tests, has a test command that runs invention-diff, or when a leaf of its second part that depends on its first plans its own end-to-end test (a test file named e2e, end_to_end or integration, or a test command running invention-diff). ' +
    "When a differential test fails, ia invention-bisect finds its first bad point between a good and a bad end, using the same subject, oracle and file or a test command whose exit status gives the verdict. The search assumes a single change in verdict. " +
    "Refuses a missing ledger and a workspace with no planner. " +
    "Returns the projection with `planned` (each node with its `attempts`, the `model` of the attempt that decided it or of the last attempt, what it `decided` and the `reason` it did not; `small_depth_used`, the depth at which the small planner model started, adapted to its recorded history), `next` and `ready_to_build`.",
  examples: [
    {
      title: "Preview the nodes the planner would plan",
      input: { workspace },
    },
    {
      title: "Plan up to twenty open nodes",
      input: { workspace, apply: true, max_nodes: 20 },
    },
    {
      title: "Plan two named nodes",
      input: { workspace, apply: true, node_ids: ["1.1", "1.2"] },
    },
  ],
} as const satisfies Pick<ToolContract, "description" | "examples">;
