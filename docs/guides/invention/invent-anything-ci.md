# Verify an invention and export a report

Use these commands locally or in a build runner. IA verifies recorded engineering state. Your coding harness checks that the current delivery meets the original requirements, including acceptance tests that run through its public interface. See the [Invent Anything workflow](invent-anything.md).

## Prepare the verification workspace

Use the [installation guide](../../installation.md) and make the `ia` executable available on the runner's PATH. Supply the exact source revision and matching `.ia/invention.json` and `.ia/events.jsonl` from your project's reviewed checkout or a trusted project artifact. Include the workspace test runner configuration in `.ia/config.json` when running the whole suite. A missing event log leaves replay unverified.

Treat `.ia/` as local project state. Share the files the check needs after reviewing their contents. Keep transient claims, logs, credentials and unrelated workspace data out of the report artifact.

## Check recorded files and replay

`verify-invention` re-hashes recorded build inputs and checks that the event log reconstructs the ledger. It runs no tests by default. The command exits nonzero when `verification.ok` is false. For a delivery check, confirm both the root phase and the verification verdict. With `report: "junit"`, the JSON result includes JUnit XML for the verification checks.

From the project root, with `jq` available:

```sh
request=$(jq -cn --arg workspace "$(pwd -P)" '{workspace: $workspace, report: "junit"}')
status=0
ia verify-invention "$request" --json > ia-verify.json || status=$?
if jq -er '.junit | strings' ia-verify.json > ia-junit.tmp; then
  mv ia-junit.tmp ia-junit.xml
else
  rm -f ia-junit.tmp
fi
test -s .ia/events.jsonl && test "$status" -eq 0 &&
  jq -e '.phase == "complete" and .verification.ok == true' ia-verify.json
```

Retain `ia-verify.json` and, when present, `ia-junit.xml`. JUnit reports the digest and replay checks. To run the configured suite as part of verification, add `whole_suite: true` to the request and require `.whole_suite.passed == true` in the JSON result. An absent `whole_suite` result means the suite did not run. Keep the original product acceptance results with the report.

## Rebuild changed nodes

`reverify-invention` runs recorded test commands and updates the ledger. Install the toolchain and dependencies the commands need. In a build runner, use a disposable checkout to avoid changing the baseline.

```sh
request=$(jq -cn --arg workspace "$(pwd -P)" '{workspace: $workspace, concurrency: 4, limit: 500}')
ia reverify-invention "$request" --json
```

`concurrency` lets independent nodes rebuild together. A configured `test_runner.batch` can share one run across leaves. Reverify also checks pins for existing software. Inspect `rebuilt`, `remaining` and `limitations`, then verify the resulting ledger. See the [reuse guide](invent-anything-reuse.md#batched-test-runs) for batch settings and the [growth guide](invent-anything-growth.md#configure-the-runner) for runner configuration.

## Inspect impact and follow progress

```sh
ia inspect-invention "$(pwd -P)" --view impact --since origin/main
```

The impact view lists changed nodes, direct rebuilds and dependent rebuilds that hinge on an interface change. Make the base ref available in the checkout. The view runs no tests.

`adopt-invention`, `reverify-invention`, `survey-invention-tests` and `dispatch-invention` accept `--progress`. Progress events go to stderr and the result stays on stdout. A mutation survey can resume using the current build's entries in `.ia/survey.jsonl`. See the [systems guide](invent-anything-systems.md#long-runs).

Build, test and agent commands run with the permissions of the process that launches IA. See the [security policy](../../../SECURITY.md#execution-and-data-boundaries).
