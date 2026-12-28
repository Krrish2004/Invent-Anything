# Build and verify Pulse

Pulse reads numbers from standard input and returns their count and arithmetic mean. This walkthrough runs the IA and REA commands used in the [23-second demonstration](../../media/demo.mp4). It uses a synthetic reference and prepared source files, so you can repeat the checks without a model account.

## Run the example

From the root of a [built checkout](../../installation.md#develop-from-a-checkout) with Python 3.10 or newer and Node.js on PATH, run the following command.

```sh
python3 -B docs/media/source/pulse_capture.py
```

The [example runner](../../media/source/pulse_capture.py) creates a temporary project, executes the CLI steps, checks their results and removes the workspace. The evidence ID varies with the input location. The last four lines should read as follows.

```text
3 builds · 5 tests passed
Ledger verified: True
{"count":3,"mean":6}
invalid number on line 2
```

The last line comes from a deliberate failure. The runner sends `3` and `x` on separate lines. Pulse must exit with status 1 and identify the second line on standard error.

## Trace a requirement to a module

The request requires a useful error for invalid readings. The reference rejects malformed input, but its error message omits the line number. IA keeps this requirement in the parser's design, and the test checks the more specific behavior.

1. **Find the mechanism.** The runner asks `ia research analyze-javascript-application` to examine the reference and export an evidence bundle.
2. **Record what the reference shows.** It starts an architecture-first workspace and cites the exported record when describing how to parse and summarize readings.
3. **Choose the interfaces.** Module `1.1` owns `parse(text)`. Module `1.2` owns `summarize(readings)`. The root connects standard input, the two functions and JSON output. The example uses Node's built-in test runner.

![The architecture view shows two ready modules and the REA citation.](../../media/architecture.png)

## Check the delivered command

Each module and the root receive a build submission with the relevant files and tests. The runner checks all five tests together and calls `verify-invention` to verify recorded files and event history. It then runs the actual Pulse command with valid and invalid input.

![Pulse passes five tests and produces the expected result and input error.](../../media/terminal.png)

| Input, one value per line | Expected behavior                                                  |
| ------------------------- | ------------------------------------------------------------------ |
| `3`, `6`, `9`             | Print `{"count":3,"mean":6}` and exit successfully.                |
| `3`, `x`                  | Keep stdout empty, report line 2 on stderr and exit with status 1. |
| `3`, blank line           | Reject the blank reading instead of treating it as zero.           |

## Try a project of your own

In a new workspace, give your coding agent the same goal with a new requirement, such as reporting the largest reading. Choose `invent_anything`, identify the affected module and add a test with only negative readings. Confirm that the program reports the largest negative value, then rerun the invalid-input tests.

For a manually controlled project, follow the [word counter example](invent-anything.md#example-a-word-counter). For a long-running build, see [project records and resumption](project-operations.md#navigate-and-resume).
