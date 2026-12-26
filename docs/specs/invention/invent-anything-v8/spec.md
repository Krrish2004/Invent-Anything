# IA v8: build systems, drive real builders, survive long runs

v7 made reuse first-class and self-verification fast (109 s for IA's 162 leaves). Three gaps remain.

1. **System-level parts are still second-class.** A boot test or a server test needs a command that differs from the unit-test runner, and it must pass when the right output appears. Programs like QEMU never exit on their own. Prebuilt artifacts (a kernel image, firmware) cannot be pinned, because only packages, git, tools and images can.
2. **Dispatch has only been driven by fake builders.** Running a real headless agent safely needs a preset that limits its tools, and a log per attempt.
3. **Long runs are fragile.** The v7 survey of 79 leaves took about 40 minutes in one blocking call. It was interrupted, duplicated and restarted, and it had no partial results and no progress.

## Requirements

### Tier 1: system-level building

- E1. **Node test commands.** A buildable or split decision may carry `test_command` (planned, `.exactOptional()`; the first item is the executable, with no shell). Test resolution uses it before the workspace runner, appending no discovered tests. A split with integration tests runs its own `test_command`, for example a boot test.
- E2. **Output expectations.** The `invention-expect` CLI and a pure matcher run a command until its combined output matches a pattern (a regular expression) or a timeout passes. A match passes (exit 0) and stops the process tree; a timeout or an early exit without a match fails. This serves QEMU serial boot tests and servers that never exit. The command is `rea invention-expect --pattern <re> --timeout-ms <n> -- <command...>`.
- E3. **File sources.** `existing.source` gains `file { path (workspace-relative), sha256 }`, pinned by the file's digest. It pins prebuilt artifacts such as a kernel image, a firmware blob or a disk image, the "assemble from existing parts" model.

### Tier 2: real builders

- F1. **Claude builder preset.** `builder.preset: "claude"` (with optional `model`, default `sonnet`) uses `rea invention-builder claude --model <m> <brief>`. That runs `claude -p` on the brief's text with tools limited to Read, Write, Edit, Glob, Grep and the workspace's test runner, with no shell other than the runner. An explicit `command` still works and wins.
- F2. **Builder logs.** Each dispatch attempt's combined output is written to `.ia/builds/<node>/attempt-<n>.log`, and `dispatched` rows gain `log` (the path).

### Tier 3: long runs

- G1. **Resumable, parallel survey.**
  - `survey_invention_tests` appends each node's row to `.ia/survey.jsonl` as soon as the node finishes, keyed by node and build id.
  - With `resume: true` it skips nodes already surveyed at their current build.
  - `concurrency` (1–3) surveys nodes in parallel, each worker in its own sandbox.
- G2. **Progress.** With `--progress`, the long CLI operations (adopt, reverify, survey, dispatch) print one JSON line per event to stderr (`{ at, operation, event, node_id?, done, total }`). The final JSON result on stdout is unchanged.

## Acceptance

- IA adopts itself from nothing, no slower than v7.
- A survey of the v8 leaves is interrupted on purpose, then `resume: true` finishes it without re-surveying the finished nodes.
- A system demo: a long-running program built by IA passes an `invention-expect` integration test. The QEMU boot of a kernel with an IA-built init moves to v9, by the user's choice.
- Dispatch with the claude preset builds at least one leaf of a small invention.
- The repo gates pass.
