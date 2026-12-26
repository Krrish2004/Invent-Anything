import type { ToolContract } from "../toolContractTypes.js";

const workspace = "/work/ia-demo";

/** Description and examples of the `dispatch_invention` tool. */
export const DISPATCH_INVENTION_TEXT = {
  description:
    "Hand the leaves that are ready to build to the builder command the user configured, then submit what it wrote. " +
    "It needs a `builder` in `.ia/config.json` (exactly one of `command` and `preset`, `concurrency` 1 to 3, `timeout_ms` and `attempts` 1 to 3; set it with configure_invention) and is refused without one. " +
    "Without `apply` (the default) it changes nothing and previews the leaves it would dispatch and the command. " +
    "With `apply: true` it runs rounds of up to `concurrency` leaves, and for each leaf it claims the node, writes the builder brief to `.ia/briefs/<id>.md`, runs `command + [brief path]` with no shell, and submits the build with the decision's planned files and the tests IA resolves; on a failure or a refusal it appends the reason to the brief as an attempt note and runs the builder again, up to `attempts`, then releases the claim; a run that gives no claude result (the command is missing or exits before claude answers) is not a failed attempt: the row carries `not_started: true`, no attempt is counted and the call stops with a limitation. " +
    "A leaf without tests gets a test-first brief that tells the builder to write the colocated test first, and its build is submitted with `require_red`. " +
    "At any concurrency, failed attempts can remove only new files at exact planned paths or implied boot inputs whose contents still match the builder's output. IA protects existing files and other nodes' claims. Check each row's `removed` and `unattributed` paths. Unattributed files stay in place. " +
    "Existing leaves (decided with `existing`) are pinned without a builder run. " +
    "`limit` (1 to 500, default 50) caps the leaves dispatched in one call and `node_ids` restricts it to the leaves you name. " +
    "It stops when no leaf can be claimed or the limit is reached. " +
    "With `apply: true` it then builds the splits that are ready and have integration `tests`, using their recorded or decided test command, and repeats while a built split makes another ready (within the same `limit`); with `node_ids` only the splits you name. Each such row has `glue: true`, with `passed` and the reason when it failed, so no hand-submitted glue is needed. " +
    "A split whose test command only reruns its children's own tests is reported in `limitations`, since it checks nothing new. " +
    'With `preset: "claude"` (and optional `model`) the command is `ia invention-builder claude --model <m> <brief>`, which runs `claude -p` with `--permission-mode acceptEdits` and only the tools Read, Write, Edit, Glob, Grep and Bash limited to `npm test`, `npx vitest`, `node --test`, `python -m pytest`, `python3 -m pytest`, `go test`, `cargo test`, `make test` and `make boot`; it never uses a flag that skips permissions, and it uses the user\'s installed Claude Code and account. ' +
    "The builder brief says IA submits the build: it names the planned files and the expected test file and tells the builder not to call any MCP submit tool. " +
    "Missing `refs/` citations and digest mismatches appear in `reference_limitations`. " +
    "The claude presets leave out the user's own Claude Code setup (CLAUDE.md, skills, plugins, hooks, MCP servers): they add `--bare` when `ANTHROPIC_API_KEY` is set and `--safe-mode` otherwise, because `--bare` cannot use an OAuth login; tools stay restricted either way. " +
    "Each attempt's combined output is written to `.ia/builds/<node>/attempt-<n>.log`, and each dispatched row carries that path as `log`. " +
    "The CLI command takes `--progress` and then prints one JSON event per line to stderr (`{ at, operation, event, node_id?, done, total }`); the final result on stdout is unchanged, and MCP progress notifications are not sent. " +
    "When a row has `decision_fault: true`, the builder refused the leaf's decision, not its code: `next` then says to reopen that leaf (decide kind `reopen`) and decide it again, quoting the refusal, instead of building the same leaf again. " +
    "A configured `reviewer` reviews each selected leaf after its tests pass and before its build is recorded. A final review checks the claimed blockers. An upheld blocker goes back to the builder when attempts remain. On the last attempt IA records the passing build and reports unresolved findings in `limitations`. The row carries `review` when reviews ran, and IA records the findings for a recorded leaf in `.ia/briefs/review-<id>.md`. The Claude preset is `ia invention-reviewer claude` with Read, Glob and Grep. " +
    "Use `ia invention-image` to compile a guest image manifest's user programs and pack them with its files into a cpio initrd. " +
    "Safety: the builder command runs the user's own command with the user's permissions, in the workspace; this is not a sandbox, so configure only a command you would run yourself. " +
    "Refuses a missing ledger and a workspace with no builder. " +
    "Returns the projection with `dispatched` (each leaf with its attempts, whether it passed and the reason it did not; with a claude builder also `spend_by_model`, the cost of its runs per model; `small_loc_used`, the leaf size that starts on the small model, adapted to its recorded history), `next` and `ready_to_build`.",
  examples: [
    {
      title: "Preview the leaves and the builder command",
      input: { workspace },
    },
    {
      title: "Dispatch up to ten ready leaves to the builder",
      input: { workspace, apply: true, limit: 10 },
    },
    {
      title: "Dispatch two named leaves",
      input: { workspace, apply: true, node_ids: ["1.1", "1.2"] },
    },
  ],
} as const satisfies Pick<ToolContract, "description" | "examples">;
