# IA v9: invent from a name

The goal from the start has been: give IA a name; it gathers knowledge (what it is, what it does, how it works), decomposes top-down until every leaf is an atomic fact, existing software or a buildable unit of at most about 120 lines, then builds bottom-up with parallel builder agents while tracking the tree.

Through v8, IA verifies, schedules, pins, batches and dispatches builders, but the decomposition is still done by an outside planner (a person or the agent driving IA). v8 also showed a real `claude -p` builder works, and that its brief was written for MCP agents rather than for a dispatched builder.

v9 moves the planning into IA, behind the same validation every decision already gets.

## Requirements

### Planning

- P1. **Planner preset and `plan_invention`.**
  - `plan_invention` (MCP) and `plan-invention` (CLI) take every node that needs knowledge or a decision, in pre-order, and run the configured planner on a planning brief. The brief holds:
    - the node's goal, its parent's glue and its siblings;
    - the rules: a binary split, leaves of at most 120 lines, existing software first, with the node's prior-art candidates;
    - the decision schema.
  - The planner returns knowledge and a decision as JSON. The claude preset uses `--json-schema` with the decide input schema and `--bare`.
  - IA records the knowledge and applies the decision through the normal commands, so every rule and schema check applies.
  - A refusal is appended to the brief and retried, up to `attempts`.
  - The config gains `planner: { preset: "claude", model? } | { command }`, with `attempts` and `timeout_ms`. The request takes `max_nodes` (1–500) per call.
  - With `apply: false`, the tool lists the nodes that would be planned, with the planner command, and writes nothing.
- P2. **Builder briefs for dispatch.** A dispatched builder's brief says IA submits the build. It names the planned files and the expected test file, and drops the MCP submit instructions.
- P3. **`rea invent "<name>: <goal>" --workspace <dir>`.** One command that:
  1. starts the invention;
  2. configures a runner if one is detected;
  3. plans until the tree is decided (or `max_nodes`);
  4. dispatches builders, then builds what dispatch does not (splits whose glue has its own integration test) through reverify with unbuilt nodes, in rounds, until the tree is complete or a round makes no progress;
  5. verifies.

  It prints the summary, progress with `--progress`, and stops with a clear limitation when the planner or a builder cannot finish. A leaf it planned whose build fails is reopened and replanned with the failure in the brief, at most twice per node and never in the last round. Prior art lists a matching `PATH` tool with the version its version command prints.

### Robustness

- R1. **Isolated agents.** The claude planner and builder presets run with `--bare` when `ANTHROPIC_API_KEY` is set, so the user's hooks, plugins, language servers and CLAUDE.md files do not leak into the run. `--bare` cannot use an OAuth login, so without the key the presets run on the normal login. Tools stay restricted either way, and no flag skips permissions.
- R2. **Service split.** The maintenance and agent tools move out of `InventionService.ts`, which is at the 240-line limit, into a second service class or module behind the same public methods.
- R3. **MCP progress.** Long MCP tools (`adopt_invention`, `reverify_invention`, `survey_invention_tests`, `dispatch_invention`, `plan_invention`) send progress notifications when the client supplies a progress token.

## Acceptance

- `rea invent "wc: count the lines, words and bytes of files given on the command line" --workspace <empty dir>` reaches `complete` with the claude planner and builders. The resulting CLI works on a sample file, and `verify_invention` reports ok.
- The planner's decisions all passed IA's own validation, and any refusals are listed with their retries.
- IA still adopts itself from nothing, no slower than v8.
- The repo gates pass.
