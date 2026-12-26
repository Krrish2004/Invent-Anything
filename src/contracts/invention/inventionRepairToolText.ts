import type { ToolContract } from "../toolContractTypes.js";

const workspace = "/work/ia-demo";

/** Description and examples of the `repair_invention` tool. */
export const REPAIR_INVENTION_TEXT = {
  description:
    "Repair the splits whose recorded build failed: find them (every split with a failed recorded build, the `node_ids` you name, or, with `defects: true`, the nodes of the open defects of `.ia/defects.jsonl`), run each failing test once more to have its output, rank the built leaves upstream of it as suspects, and hand each node to the repair of one node: the builder changes the source and the tests of the listed leaves until the failing command passes. " +
    "Each node goes to the builder with a brief that holds what fails (the command and the end of its output), the leaves it may change and why each is suspected, and the rules of the task. " +
    "Applying a repair needs a `builder` in `.ia/config.json`; set it with configure_invention. " +
    "Safety: the builder command runs the user's own command with the user's permissions, in the workspace; this is not a sandbox, so configure only a command you would run yourself. The builder may change the source and the tests of the listed leaves only. " +
    "For a failing node, the initial rerun must finish with a nonzero exit code or IA lists the node in `repair.skipped`. A timeout, cancellation, runner error or missing exit code never proves failure. " +
    "IA restores the failing node's own test files. The old tests run against the change, a new test must fail on the old code unless `require_red` is false, and the failing command must pass. " +
    "Unattributed new files stop the repair of that node. IA leaves them in place and names them in `reason`. On failure IA restores saved files in scope and removes only new tests attributable to the listed leaves. It preserves other nodes' claims and reports later edits detected during rollback. Avoid concurrent edits. " +
    "Without `apply` (the default) it changes nothing and previews the failing nodes, their test commands and their suspects (`repair.preview`), and starts no process. " +
    "A change order (`change`) states one change across the named complete leaves, checked by the test command of the one node you name; it needs exactly one node id and `suspects`, and runs no test of its own. " +
    "With `defects: true` the failing nodes and their suspects come from the open defects of `.ia/defects.jsonl`: the leaf that owns the guilty stage is the one suspect, and a repaired node settles its defect cases (`repaired through node <id>`), which the next suite run closes or reopens. " +
    "Caps: `limit` (most failing nodes handled in this call, default 3), `max_repairs` (most builder runs for one node, default 2), `max_suspects` (most leaves listed for the builder, default 8), `timeout_ms` (per test command, default 300000) and `max_usd` (stop starting builder runs once the builder spend of this call reaches it). " +
    "The CLI command takes `--progress` and then prints one JSON event per line to stderr; MCP clients that pass a progress token receive notifications/progress. " +
    "A node whose contract must change is not a repair: use decide_invention_node with an amend. " +
    "Refuses a missing ledger, a named node that does not exist, a change order without exactly one node id and suspects, and apply in a workspace with no builder. " +
    "Returns the projection with `repair`: `repair.nodes` (each node with its `attempts`, whether it was `repaired`, the `reason` it was not, its `spend`, and the files IA `restored` and `removed`), `repair.stopped` (done, limit, budget, journal_error, not_started or cancelled), `repair.skipped` (the nodes IA could not prepare and why) and `repair.preview` (the preview of a call that applies nothing); with `spend` (the builder runs of this call) and `limitations` (the nodes not repaired, the changes without a new failing test, the nodes skipped and why the call stopped short).",
  examples: [
    {
      title: "Preview the failing nodes and their suspects",
      input: { workspace },
    },
    {
      title: "Repair one node within two dollars",
      input: { workspace, node_ids: ["1"], apply: true, max_usd: 2 },
    },
    {
      title: "Preview a change order across two leaves",
      input: {
        workspace,
        node_ids: ["1"],
        change: "Report the line of a bad token.",
        suspects: ["1.1", "1.2"],
      },
    },
  ],
} as const satisfies Pick<ToolContract, "description" | "examples">;
