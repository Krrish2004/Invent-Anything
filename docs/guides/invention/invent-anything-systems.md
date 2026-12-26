# Invent Anything: building systems

Use these tools to build and verify systems that need custom test commands, persistent processes, artifact digests or resumable test surveys. The coding harness defines acceptance at the system's public interface and chooses the environments needed to test it. IA runs and records the configured checks. See the [main workflow](invent-anything.md) and the [verification guide](invent-anything-ci.md).

## Node test commands

A `buildable` or `split` decision may carry `test_command`. The first item is
the executable and there is no shell. Test resolution uses it before the
workspace runner and appends no discovered tests. A split with
`integration: "tests"` uses it for its glue build, for example a boot or server
test. The order is: an explicit `test_command` in `submit-invention-build`, then
the node's own `test_command`, then the runner from `.ia/config.json` with the
tests IA discovers.

## Programs that never exit

A server or an emulator does not exit on its own, so its exit code says nothing.
`ia invention-expect` runs a command until its combined output matches a
regular expression:

```bash
ia invention-expect --pattern <re> --timeout-ms <n> [--cwd <dir>] -- <command...>
```

A match exits 0 and stops the whole process tree. A timeout, or an early exit
without a match, exits 1. It prints one JSON status line. The pattern is a
regular expression with the `u` flag; the timeout defaults to 60000 and is at
most 3600000. Use it as a node's `test_command`:

```json
{
  "kind": "split",
  "glue": "The server starts the router and answers on a port.",
  "integration": "tests",
  "test_command": [
    "ia",
    "invention-expect",
    "--pattern",
    "listening on 8080",
    "--timeout-ms",
    "10000",
    "--",
    "node",
    "src/server.js"
  ],
  "children": [
    { "title": "Router", "goal": "Map a path to a handler." },
    { "title": "Server", "goal": "Listen and dispatch requests." }
  ]
}
```

An emulator boot test has the same shape. This is an example command only; the
machine options, the kernel path and the pattern depend on your system:

```json
[
  "ia",
  "invention-expect",
  "--pattern",
  "login:",
  "--timeout-ms",
  "60000",
  "--",
  "qemu-system-x86_64",
  "-nographic",
  "-kernel",
  "vendor/bzImage"
]
```

## File sources

An existing leaf may be a prebuilt file, pinned by its digest:

```json
{
  "existing": {
    "source": {
      "kind": "file",
      "path": "vendor/bzImage",
      "sha256": "<64 hex characters>"
    }
  }
}
```

`path` is relative to the workspace. Like every existing leaf it is submitted
with `files: []`, never built or tested; a missing or different file is refused
as `existing_missing`.

## The claude builder preset

`builder` in `.ia/config.json` takes exactly one of `command` and `preset`:

```json
{ "builder": { "preset": "claude", "model": "sonnet", "attempts": 2 } }
```

`model` is optional. Dispatch then runs
`ia invention-builder claude --model <m> <brief>`, which runs `claude -p` with
the brief, `--permission-mode acceptEdits`, and these tools only: Read, Write,
Edit, Glob, Grep, and Bash limited to `npm test`, `npx vitest`, `node --test`,
`python -m pytest`, `python3 -m pytest`, `go test`, `cargo test`, `make test` and `make boot`. It never uses a flag that skips permissions. It runs the Claude
Code you have installed, with your account, so it uses your quota and your
credentials. The tool limits are not a sandbox: the process still has your
permissions in the workspace.

## Builder logs

Each attempt's combined output is written to `.ia/builds/<node>/attempt-<n>.log`,
and the `dispatched` rows of `dispatch-invention` carry its path as `log`.

## Long runs

`survey-invention-tests` writes one row per node to `.ia/survey.jsonl` as soon
as the node finishes. It first runs the node's tests unmutated; a node whose
tests fail gets no score. Pass `resume: true` to skip the nodes the journal
already holds for their current build, so an interrupted survey continues.
`concurrency` (1 to 3) surveys nodes in parallel, each in its own sandbox copy;
above 1 it requires `isolate: true`.

Survivors found in isolated copies are confirmed serially in the workspace.
Before copying a sandbox, IA checks for space for the copy plus
`REA_IA_SANDBOX_RESERVE_MB` (1024 MiB by default) on the destination filesystem.

On `adopt-invention`, `reverify-invention`, `survey-invention-tests`,
`dispatch-invention`, `plan-invention`, `harden-invention` and
`repair-invention`, `--progress` prints JSON lines to stderr. MCP clients can
send a progress token to receive progress notifications.
