# Invent Anything in CI

Run [Invent Anything](invent-anything.md) verification on every push, fail the
build when the ledger no longer matches the code, and publish a JUnit report.
`verify-invention` runs no tests and no model: it re-hashes built files and
replays the event log.

## Commit `.ia/` first

CI can verify only what it checks out. IA does not add `.ia/` to any ignore
file, but a repository may ignore it, in its local
`.git/info/exclude`. Check with `git check-ignore -v .ia`. If it is ignored,
remove the entry, then commit `.ia/invention.json`, `.ia/events.jsonl` and
`.ia/config.json`. Without them `verify-invention` has no ledger to read.
`.ia/claims.json` is lease state and need not be committed.

## Set up a repository

`configure-invention '{"workspace":"<ws>","detect":true}'` previews the test
runner IA infers from `package.json`, `pyproject.toml`, `go.mod` or
`Cargo.toml`, with its reasons; add `"apply":true` to write
`.ia/config.json`, then commit it. See the
[growth guide](invent-anything-growth.md).

## Verify on every push

`verify-invention` prints one JSON result and exits non-zero when
`verification.ok` is false, so the step fails the job. With `"report":"junit"`
the result also has a `junit` string, one test case per built node's file
digests plus one for the event replay.

```yaml
name: invention
on: [push, pull_request]
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - name: Verify the invention
        run: ./node_modules/.bin/ia verify-invention '{"workspace":"${{ github.workspace }}","report":"junit"}' --json > ia-verify.json
      - name: Extract the JUnit report
        if: always()
        run: jq -er '.junit | strings' ia-verify.json > ia-junit.tmp && mv ia-junit.tmp ia-junit.xml
      - name: Publish the report
        if: always() && hashFiles('ia-junit.xml') != ''
        uses: actions/upload-artifact@v4
        with:
          name: ia-junit
          path: ia-junit.xml
```

Add `ia-agents` as a development dependency in the project you want CI to verify. Build and pack the [standalone package](../../../README.md#build-from-source), then install its tarball with `npm install --save-dev`. Commit the lockfile and ensure the tarball is available to CI at the recorded location. The
`if: always()` steps still publish the report after a failed verification. If verification fails before printing a JUnit result, read the verification step log. Feed `ia-junit.xml` to a JUnit report action of your choice.

## Reverify on source changes

`reverify-invention` re-runs recorded builds, so it needs your test runner and
dependencies. It reads `.ia/config.json` for unbuilt nodes only; recorded builds
keep their own test command. Use it as a separate job, limited to pushes that
touch source files.

```yaml
name: invention-reverify
on:
  push:
    paths: ["src/**", ".ia/**"]
jobs:
  reverify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: ./node_modules/.bin/ia reverify-invention '{"workspace":"${{ github.workspace }}","concurrency":4,"limit":500}' --json
      - run: ./node_modules/.bin/ia verify-invention '{"workspace":"${{ github.workspace }}"}' --json
```

`concurrency` (1 to 8) rebuilds independent nodes together. With a
`test_runner.batch` in `.ia/config.json` (`args` with `{report}`, and a `format`
of `vitest-json`, `jest-json` or `junit`), a round runs one test command for all
its leaves and falls back to per-leaf runs if the report is missing. Pinned
existing leaves are re-checked too, so a changed lockfile entry, package, tool
version or git checkout makes them stale. The command prints
`limitations` when it stops early, but only `verify-invention` sets a failing
exit code; run it after `reverify-invention` to gate the job. The rebuilds
change `.ia/invention.json` in the CI checkout only; commit them from a
developer machine.

## Dispatch builders

`dispatch-invention` runs the `builder` command from `.ia/config.json` on each
ready leaf's brief. Without `apply` it only previews. It runs your command with
the job's permissions, so use it in CI only with a builder you trust and the
secrets that builder needs; see the [reuse guide](invent-anything-reuse.md).

## Show a pull request's impact

`inspect-invention <ws> --view impact --since <ref>` lists the nodes a change
touches: `changed`, `rebuild` and `rebuild_if_interface_changes`. It runs no
tests. It needs the base ref in the checkout, so fetch full history.

```yaml
name: invention-impact
on: pull_request
jobs:
  impact:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - name: List the nodes this pull request touches
        run: ./node_modules/.bin/ia inspect-invention "${{ github.workspace }}" --view impact --since origin/main
```

## Long runs and progress

`adopt-invention`, `reverify-invention`, `survey-invention-tests` and
`dispatch-invention` accept `--progress`, which prints one JSON event per line
to stderr (`{ at, operation, event, node_id?, done, total }`) and leaves the
result on stdout unchanged, so a job log shows where a long step is. A CI
survey can pass `resume: true` with `isolate: true`: it skips the nodes
`.ia/survey.jsonl` already holds for their current build, so commit or cache that
file between runs. See the [systems guide](invent-anything-systems.md).

## Limits

IA is model-free, C and C++ are out of scope, and a sandbox is not a security
boundary. The test command runs with the CI job's permissions.
