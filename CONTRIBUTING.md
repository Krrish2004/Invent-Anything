# Contributing to Invent Anything

IA provides shared CLI and MCP workflows for architecture, builds, tooling and verification. The coding harness interprets requirements, evaluates the evidence and decides whether the delivery meets the goal. Changes to that workflow should follow the [product contract](docs/specs/invention/autonomous-delivery/spec.md). Discuss changes to execution, mutation or other side effects with the maintainer before substantial integration work.

## Development

Use the Node.js and npm versions in `.nvmrc` and `package.json`.

```sh
npm ci
npm run check:fast
npm test
```

`npm test` builds the runtime and runs the test suite. Run `node scripts/ia.mjs --help` to exercise the built checkout's CLI. Check the affected CLI and MCP contracts for changes to shared workflows. Prefer public entry points for regressions. Record fixture checks and checks against real providers, toolchains or emulators with their respective coverage.

Put current user instructions in [the guides](docs/README.md). Run `npm run test:local -- tests/conformance` after changing workflow guidance or examples. The versioned specifications record design and historical acceptance scope. Keep local `.ia/` state, generated artifacts and credentials out of this repository.

For candidate metadata, archive checks and the local documentation site, see [local release qualification](docs/development/release.md).

## Issues and pull requests

Open a bug report with the command or tool name, platform, version, expected behavior and observed result. Include the smallest useful evidence and distinguish source findings from behavior you reproduced. Use a feature request for a new workflow and the [security policy](SECURITY.md) for private reports.

Use a Conventional Commit subject and PR title, such as `fix: preserve partial verification results`. Mark breaking changes with `!` in the title or a `BREAKING CHANGE:` footer. Explain the problem, the user-visible change, the checks that ran and any remaining verification gaps.

The human author reviews and owns the final diff, checks the verification evidence and fills in the author readiness checklist when the PR is ready for maintainer review.
