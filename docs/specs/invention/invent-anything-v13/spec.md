# IA v13: cheaper planning

After v12, builders are cheap (haiku leaves at $0.37 and $0.46 in the `wc` run) and planning is the cost: the three planner runs took $3.22 of $4.04, about $1.07 and 590,000 input tokens each. The planner is a read-only `claude -p` run with Read, Glob and Grep; most of its input is claude's own context plus what it reads, repeated each turn.

## Requirements

- P1. **Spend by kind.** `invent` results report `spend_by_kind: { planner, builder }` beside `spend`, so the split is visible without adding up entries.
- P2. **A dollar cap per run.** The claude CLI (2.1.326) has no turn limit but has `--max-budget-usd` in print mode. `planner.max_run_usd` and `builder.max_run_usd` (positive, default unset) are passed to the claude presets as that flag. A run that hits its cap without an answer is a refusal (planner) or a failed attempt (builder), handled like any other.
- P3. **A smaller planner for deep nodes.** `planner.small_model` and `planner.small_depth` (default 3): a node at that depth or deeper is planned with the small model first; a refused answer is retried with the normal model. The planned entry names the model used.
- P4. **Per-model builder costs.** `.ia/costs.json` keeps builder totals per model as well as per kind; the builder estimate uses the model the next run would use (the small model for a small leaf). Old files without per-model entries still parse.

- P5. **Leave the user's setup out (found during acceptance).** Without `ANTHROPIC_API_KEY` the presets used no isolation, so every planner and builder run loaded the user's own Claude Code setup: a trivial haiku reply started with 265,045 context tokens and cost $0.27, and a sonnet planner's first turn cost $1.09 before it did any work. `claude --safe-mode` disables CLAUDE.md, skills, plugins, hooks and MCP servers while auth, built-in tools and permissions work normally (the same reply: 2,466 tokens, $0.0005). The presets now add `--safe-mode` when there is no API key and `--bare` when there is one.

## Acceptance

- A real `rea invent` run with `planner.small_model: "haiku"` and `planner.max_run_usd` set spends less on planning than v12's run of the same goal ($3.22), and still reaches `complete`.
- `spend_by_kind` adds up to `spend`.
- IA still adopts itself from nothing, no slower than v12 on the same machine.
- The repo gates pass (the Grok verifier failure is accepted).
