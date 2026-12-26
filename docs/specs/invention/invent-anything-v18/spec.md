# IA v18: complete means the whole thing works, and the first step to C

v17 built a working compiler with IA: the Tiny run reached `complete` for $2.13, and 31 of 31 corpus programs ran the same compiled and interpreted. But running every test of that workspace gave 172 of 173. The failing test belonged to no leaf: it was left by a failed attempt of the corpus leaf before a replan gave it other files. IA neither removes a superseded attempt's files nor runs the whole suite, and its unowned-file check skips test files, so a tree can be `complete` while the workspace's own test command fails. The v17 survey also stopped once on a staging failure, and suggested a test path (`src/cli/…test.ts`) that this repo's test runner never runs.

The loop's goal is software of the class of compilers, kernels and drivers. Kernels and drivers are written in C (the user allowed C), and IA has only run Node and Python workspaces.

## Requirements

- P1. **Superseded attempts leave nothing behind.** When a leaf's decision is reopened or replaced, the files written by its earlier attempts that the new decision does not plan and no other node owns are removed (each removal listed in the result). `verify_invention` reports files under the workspace's source and test folders that no node owns, test files included, as problems.
- P2. **Complete means the whole suite passes.** At the end of `invent`, and in `verify_invention` when asked (`whole_suite: true`), IA runs the workspace's test runner command once over everything. A failure is a limitation naming the failing tests, and `invent` does not report `complete` while it fails.
- P3. **A survey survives one node's failure.** A node whose mutation staging or baseline run fails gets no score and a line in `limitations`; the survey continues with the other nodes.
- P4. **Suggested test paths follow the runner.** A strengthening brief suggests the colocated test path only when the workspace's test runner discovers tests there; otherwise it suggests the folder of an existing test that already imports the module. Reverify's colocated-test rediscovery follows the same rule.
- P5. **C workspaces.** `rea invent --runner c` scaffolds a C workspace (a Makefile with `test` running each `tests/test_*.c` built against `src/`, with a tiny assert header and no dependencies). IA discovers C tests (`tests/test_<name>.c` for `src/<name>.c`), orders files by `#include "…"` edges, and mutates C (the existing operators, plus `return 0;` for a removed value). The planner brief names the C conventions.
- P6. **A missing dependency is caught when the leaf is decided.** The MCP-driven acceptance run (a stack VM with an assembler and a reference interpreter, planned and built from Claude Code through the rea MCP tools) reached `complete` for about $0.69, but two of its seven leaves were decided without the dependency they import (`bin/run.mjs` imports `src/assembler.mjs`; `bin/ref.mjs` imports `lib/ref-parse.mjs`). Each wasted a builder run on an `undeclared_dependency` refusal. A new buildable decision whose interface or approach names a file that another node owns or plans is refused unless that node is upstream of the leaf given the decision's own `depends_on`. The refusal names the node to add to `depends_on`. Named paths resolve against the folders of the leaf's planned files, so `../lib/x.mjs` resolves too. Naming an upstream node's file (an import) is allowed. The check runs only where new decisions arrive (decide and plan), never in replay or adoption.
- P7. **After a decision fault, the next step is to decide again.** When `dispatch_invention` reports a leaf with `decision_fault: true`, the result's `next` tells the caller to reopen that leaf and decide it again, quoting the refusal, instead of telling it to build the same leaf again.
- P8. **An end-to-end test above a split closes its gap.** A split with no integration test is not reported as an end-to-end gap when it, or an ancestor split with integration `tests`, has a test command that runs `invention-diff`.

- P9. **Sandboxes never fill RAM.** Sessions on the user's machine kept crashing. `/tmp` there is a RAM-backed tmpfs, and it held three sandboxes left by IA runs that died three days earlier. Each was a full copy of a Python workspace, 3.5 GB of it untracked experiment data: 9.6 GB of RAM in all, with swap full. Now:
  - Sandboxes go on disk, in `REA_IA_SANDBOX_DIR` or else `~/.cache/rea/ia-sandboxes`, not the system temporary folder.
  - Untracked files over 8 MiB are not copied.
  - A copy over 2 GiB is refused with the largest folders named.
  - Sandbox folders older than 12 hours, in the sandbox root or the old temporary location, are removed before a new sandbox is made.

## Acceptance

- The Tiny compiler workspace from v17 runs every test green after IA cleans it (the stale test is removed), and `verify_invention` with `whole_suite: true` passes.
- A real `rea invent --runner c` run builds a small C library (a fixed-size allocator and a ring buffer with unit tests) to `complete`, its whole suite green.
- The v18 survey continues past a forced staging failure in a test.
- IA adopts itself, with IA's own time reported apart from the test run.
- The repo gates pass (the Grok verifier failure is accepted).
