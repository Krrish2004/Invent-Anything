# IA v21: tests strong enough for a production compiler

v17 built the only compiler IA has made so far. Its second run reached `complete` for $2.13: 671 source lines in 16 leaves, a reference interpreter that IA also built, and 31 hand-written programs of 3 to 6 lines, all matching under `invention-diff` on the first attempt. That is far from a production compiler, and the archived runs show what would break first at that size:

- **Test data was planned as code.** Run 2 spent 7 of its 31 nodes on 109 lines of corpus. One corpus leaf cost $0.70 over 9 builder runs for 53 lines of data, a third of the run. Its first decision had no test of its own. Its second had a `sh -c` line with an inverted `awk` check that could never pass. Its third had a `node -e` line that only counts files: it passed and checked nothing.
- **A failing program names no stage.** `invention-diff` prints up to five mismatches. Nothing says which stage of the compiler went wrong, or which leaf to reopen.
- **The reference was built, not reused.** In the v18 stack VM run, 4 of the 7 leaves were the reference interpreter. This machine has `gcc`.
- **No real suite can be run.** A conformance suite never passes whole on a young compiler, and IA has no list of known failures. IA pins one file by its sha256 and a git checkout by its HEAD only, so an edited work tree still pins, and nothing pins a folder.
- **The runner is not safe on a loaded machine.** The v17 runner keeps all the stdout of a run in memory, with no limit, and fuzzing makes programs that loop and print without end. The user's laptop crashed several times this week under load.

The loop's goal stays software of the class of compilers, kernels and drivers. v21 gives IA the tests a real compiler is checked with: a seeded fuzzer, golden files, a pinned suite with an honest list of expected failures, a report that names the stage at fault, and conventions that tell planners and builders how a compiler is cut and tested. It adds no MCP tool and no persisted field: `invention-diff` gains options and an output limit (P7), `invention-fuzz` is a new CLI-only command, dispatch submits planned test data with a leaf's tests (P9), two reports change (the end-to-end gap report in P1, the unowned-file report in P4), and the rest is brief text and a check made when a decision arrives (P10). Not in v21: red and mutation checks on every dispatched leaf, an automatic repair of a failed integration test, parallel cases, and a kill of the whole process group on a time limit.

Nothing of this version has been compiled, tested or run. Running anything was forbidden while the code was written, because of the crashes, so every file was checked by reading only. The requirements say what must hold. The acceptance list says what will prove it. No number for v21 exists yet.

## Requirements

- P1. **Seeded differential fuzzing with saved and reduced failures.** `rea invention-fuzz --generator <argv> --subject <argv> --oracle <argv>` is a CLI-only command, like `invention-diff`. Its three commands are JSON arrays of argv strings, run with no shell. For each seed it runs the generator, takes its stdout as one input, runs the subject and the oracle on that input, and compares exit codes and stdout as `invention-diff` does. A split near the root can use it as its `test_command`.
  - Seeds count up from `--seed-start` (default 1), `--seeds` of them (default 100, at most 100000). `{seed}` in a word of the generator's argv becomes the seed. With no such word the seed is appended as the last argument. Nothing is random and no clock is read, so the same options give the same run and the same report.
  - Each failing input is saved in `--save-dir` (default `corpus/regressions`) as `seed-<n><ext>`, where `<ext>` is the value of `--ext` (default `.txt`). The work file whose path the subject and the oracle get has the same extension, so a driver that picks the language by the extension, as `gcc` does, needs `--ext .c`. With `--reduce`, the smallest input found that still fails the same way is saved beside it as `seed-<n>.min<ext>`.
  - Reduction removes lines by delta debugging, within `--max-reduce-tests` runs for one input (default 500). "The same way" means the same class of failure and the same exit code of the oracle, so a reduction cannot slide into an input that the oracle rejects. A seed that timed out is saved and not reduced.
  - A run that could not have failed is a failure: every seed gave the same input, or the oracle gave no output and a non-zero exit code for every input. The same command given as subject and as oracle is refused.
  - A generator that exits non-zero, times out or prints nothing is a failing seed. A command that cannot be started stops the run. The run also stops after `--max-failures` failing seeds (default 5).
  - It prints `N of N seeds match` and exits 0, or prints up to 5 failures and exits 1.
  - As a `test_command` the whole run has IA's 300 seconds, and the report is printed only when the run ends, so a run that IA stops at the limit leaves no report. A fuzz split gives `--seeds` a number that fits (about 50 for a subject that compiles and runs each input, an estimate like the 300 cases of P8) and no `--reduce`: reduction can add `--max-reduce-tests` runs of the subject and the oracle for each of up to `--max-failures` failing seeds. A failing seed `<n>` is reduced by hand, with the same command and `--seed-start <n> --seeds 1 --reduce`.
  - The fuzzer does not replay saved inputs. `rea invention-diff` with `--corpus "corpus/regressions/*"` replays them by hand. That replay is no standing test: a corpus that matches no file is a failure, and the folder holds no file until a seed has failed. Claude Code adds a reduced input to the corpus by hand, once the fault is understood.
  - A split that runs `invention-fuzz` counts as an end-to-end test in the gap report, as one that runs `invention-diff` does.
- P2. **Golden files for the differential runner.** `rea invention-diff --expected-ext <suffix>` in place of `--oracle` compares the subject with expected files. It is for a language with no reference, and for programs that must be rejected.
  - The expected stdout of a corpus file `X` is the file `X` plus the suffix: `corpus/a.src` and `.expected` give `corpus/a.src.expected`. The expected exit code is 0, unless a file `X.exit` exists. That file holds one number from 0 to 255.
  - Files that end in the suffix or in `.exit` are golden files and never cases, so a glob such as `corpus/*` works.
  - A case whose expected file is missing or cannot be used fails the run before any case runs. It is never a pass.
  - The comparison is the one of v17: the exit code, then stdout up to trailing white space. A mismatch prints `expected` where an oracle run prints `oracle`.
  - Exactly one of `--oracle` and `--expected-ext` must be given.
  - No mode writes or updates expected files. They come from the reference or from the rules of the language.
  - A command with `--oracle` and none of the v21 options runs and prints byte for byte as in v17, apart from the output limit of P7. So the test commands recorded in old ledgers keep their meaning.
- P3. **An honest list of expected failures.** `--expected-failures <file>` names the cases that are known to fail, one `<path>: <reason>` per line. Paths are exact corpus paths, with no patterns. A line that starts with `#` is a comment. The same path twice is an error.
  - A listed case still runs. When it fails it is an expected failure: it is counted in the tally and does not fail the run.
  - A listed case that matches is an `UNEXPECTED PASS` and fails the run, so the list cannot rot.
  - A listed path that is no case of the corpus is a `STALE` line and fails the run, so a typing error cannot hide a case.
  - The planner is told to list only the cases the goal leaves out, each with the missing feature as its reason, and never to add a case because it fails. Builders are told never to delete or weaken a corpus file, an expected file or a line of the list.
- P4. **Pinned conformance suites.** A suite is kept in the workspace as plain files. The output of `sha256sum`, kept in a file inside the suite folder, is its manifest. An existing leaf of kind `file` pins the manifest by its sha256, so no new kind of source is needed.
  - With `--manifest <file>` the runner checks the suite before any case runs. Every file the manifest lists must exist with its listed sum. Every file the run uses (each case, each expected file, each `.exit` file) must be listed.
  - So an edited file, a removed case and an added case all fail, each with a `FAILED manifest` line, and no case runs.
  - The manifest must not list itself. It lists at most 50000 files and is at most 16 MiB.
  - A git checkout inside the workspace is not a pinned suite: a pin of kind `git` compares HEAD only, and sandbox copies leave a nested checkout out. The docs say to vendor a suite as plain files.
  - After a wanted change to the suite, the manifest is made again and the leaf is decided again with the new sum.
  - A corpus glob or a manifest named in a test command does not make IA report the files of the suite as unowned.
- P5. **A large suite reports every failing case.**
  - `--summary` prints one line for each directory of the corpus, `<directory>: <matched> of <total> cases match`, with the expected failures of that directory counted. With more than 40 directories, only those with a case that does not match are printed.
  - With more than five failing cases, each further one is named in a line `FAILED <file>: <reason>`, at most 200 of them. In v17 the sixth failing case was never named.
  - These lines come first. The five detailed blocks, the problems of the list, the summary and the tally come last, in that order, because IA keeps the last 4000 characters of a test's output. The tally is `<matched> of <total> cases match`, followed by the number of expected failures when there are some.
  - One test command must end within IA's 300 seconds, and one corpus holds at most 2000 files. A larger suite is cut into several splits, one glob each, each with its own list of expected failures.
- P6. **A failing case names the stage at fault.** `--stages <JSON>` gives up to 16 stage commands in pipeline order, each an object with a `name` and an `argv`. A stage command runs the input program as of that stage: an interpreter for the syntax tree or for an intermediate form, then the back end.
  - For each of the first five failing cases the runner runs the stages in order on the same input. It compares each with the same reference: the oracle's run, or the run the expected files describe. It stops at the first stage that differs.
  - Under the mismatch it prints `first failing stage: <name> (<reason>)`, or `every stage matches; the fault is after stage <name>`, or `no stage was compared; the reference run timed out`.
  - The stage runs are part of the same test command and its 300 seconds: at most five cases times 16 stages, each with the time limit of one run. `invention-diff` prints its report when it ends, as the fuzzer does, so a run that IA stops at the limit leaves none.
  - A stage is named with the word in the file name of its pass (`src/lower.c` gives `lower`), so the name leads Claude Code to the leaf to reopen.
  - IA does not repair that leaf by itself. The docs give the recipe: find the stage, add a failing unit test to its leaf, fix it, then rebuild its dependents.
- P7. **The runner is safe on a loaded machine.**
  - A run that prints more than 8 MiB of stdout is killed and counted as timed out. So two runs that both print without end never match, and the fuzzer does not try to reduce such a seed.
  - An expected file over 8 MiB and a manifest over 16 MiB are refused unread.
  - In the fuzzer, and in `invention-diff` with a v21 option, the subject and the oracle of a case have both ended before a failure to start one of them is reported, so no child is left running.
  - Cases, stages and seeds run one after another, with at most two processes at a time.
  - On a time or output limit only the started process is killed. So a driver script must end with `exec` of the program it runs, and the conventions say so.
  - The fuzzer keeps one work file at a time, in `--work-dir` (default `.ia/fuzz`), and deletes it when the seed ends. Neither command writes to the system temporary folder, which is RAM-backed on this machine.
- P8. **The planner and the builders know compilers.** When the invention's name or root goal names a compiler or an interpreter, and the workspace is not a kernel workspace, the planning brief gains a section `Compiler conventions` and each builder brief a short one. The kind is read from whole words (compiler, transpiler, assembler, code generator; interpreter, bytecode, virtual machine, programming language), with no marker file and no config field.
  - Shared forms first. Tokens, the syntax tree and each intermediate representation are leaves of their own, each with its data types, a printer and a reader of one stable text form, and an invariant check. Every stage leaf depends on them. This is aimed at the missing dependencies of the v17 runs (3 leaves in run 1, 2 in run 2).
  - One leaf per stage or pass, tested by unit tests on small inputs written in that text form, without running earlier stages.
  - The reference is existing software, pinned as an existing leaf of kind `tool`, not code to build.
  - Drivers are leaves. A driver takes one source file, compiles and runs it, prints the program's output with error text on stdout too, and passes on the exit code. It is run as `sh bin/run` or `node bin/run.mjs`, and a script ends with `exec`.
  - The root split has a differential test over a corpus, with `--stages` when the driver can run a program as of each stage. Golden files cover rejected programs. Fuzzing and each conformance run get a split of their own near the root.
  - No leaf holds only test data. No test command is an inline script. One test command ends within five minutes, about 300 compile-and-run cases. Test programs mean one thing: no undefined behaviour, and bounded loops.
  - A fixpoint test is asked for only when the goal says self-hosting.
  - Nodes deeper than depth 2 get only the four leaf rules, in the same words.
  - Builders are told: test a pass on small inputs in the text form and compare the printed output; keep printed forms deterministic; give every error path a message and a non-zero exit code, never a crash; never take expected text unchecked from the code under test. A builder of a leaf whose test command runs corpus files is told that those files are its tests.
- P9. **Test data are not source lines.** Files under `corpus/` or `golden/`, at the workspace root or directly under `tests/` or `test/`, are test data. When a leaf plans them together with a source file, dispatch submits them with the leaf's tests. They are then hashed for staleness and owned by the leaf, but not counted against the line limit, not stubbed by the red check and not mutated.
  - A leaf that plans no source file is built as before: its data still counts as source lines. The planner brief says so.
  - The rule fails closed. A real test file stays a test file. A path with a backslash, a `..` step or a leading `/` is not data.
  - Batched test runs and the step that adds new colocated tests never give a recorded data file to the test runner as a test.
- P10. **A test command that cannot fail is refused when it is decided.** The check runs only where new decisions arrive (decide and plan), never in event replay or adoption: the archived compiler run holds both of its bad commands, and its ledger must still load. The planner gets the reason back as an attempt note. A new split or buildable decision is refused with the rule `unsafe_test_command` when its `test_command`:
  - is an inline script (`node -e`, `python -c`, `perl -e` and the like);
  - is a shell script (`sh -c`) other than test runner commands joined by `&&`, the form IA writes itself and the v18 `clib` run used;
  - runs `invention-diff` with no `--subject`, with no `--corpus`, with options that do not parse, or with a subject equal to the oracle.

## Acceptance

Every step below is still to do. Each one runs inside the capped runbook `ia-archive/run`, one script at a time.

- The new unit and boundary tests run for the first time and pass.
- Scripted checks on a toy subject: golden mode (a pass, a mismatch, a missing expected file); a manifest that catches an edited expected file before any case runs; a list of expected failures that catches an unexpected pass and a stale line; `--stages` naming a planted bad stage.
- `rea invention-fuzz` finds a planted bug, saves the failing input and reduces it, and prints the same bytes on a second run with the same options.
- The v17 and v18 archives still verify with the new build: the ledgers of `compiler-2` and `mcp-vm` load, and their recorded `invention-diff` commands print what they printed.
- A compiler built with IA, driven from Claude Code through the MCP tools: a small C subset to assembly, with the installed `gcc` pinned as an existing leaf of kind `tool` and used as reference oracle, assembler and linker; a vendored suite pinned by its manifest and run with a list of expected failures and the summary; a fuzz test near the root. It reaches `complete`, or its blockers are written down as the next spec. Recorded: nodes, leaves, dollars, the share of dollars spent on attempts that could not pass (v17 run 2: 46%), decision faults per leaf, leaves that hold only test data (target: none), and expected failures in the suite.
- `survey_invention_tests` on the leaves of that compiler.
- IA adopts itself, with IA's own time reported apart from the test run.
- Survey and reverify of the v21 leaves with `changed_since`.
- The repo gates pass (the Grok verifier failure is accepted).
