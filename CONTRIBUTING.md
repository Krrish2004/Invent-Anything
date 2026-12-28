# Contributing to Invent Anything

Follow AD-01 through AD-08 when changing IA’s engineering workflow. Read the [product contract](docs/specs/invention/autonomous-delivery/spec.md), [implementation map](docs/specs/invention/autonomous-delivery/plan.md) and [verification checklist](docs/specs/invention/autonomous-delivery/tasks.md). Discuss changes to execution, mutation or other side effects with the maintainer before substantial integration work.

## Development

Use the Node.js and npm versions in `.nvmrc` and `package.json`.

```sh
npm ci
npm run check:fast
npm test
```

`npm test` builds the runtime and runs the IA tests. Use `node scripts/ia.mjs --help` to inspect the built CLI and `node scripts/ia.mjs research mcp doctor --json` to check embedded REA startup. For changes to shared workflows, test the affected CLI and MCP contracts through their public entry points. Report the platform, commands, observed results and scope of each fixture or live-provider check.

Put current user instructions in [the guides](docs/README.md). Run `npm run docs:check` after editing documentation and `npm run test:local -- tests/conformance` after changing workflow guidance or examples. Keep local `.ia/` state, generated artifacts and credentials out of Git.

For candidate metadata, archive checks and the local documentation site, see [local release qualification](docs/development/release.md).

## Issues and pull requests

Open a bug report with the command or tool name, platform, version, expected behavior and observed result. Include the smallest useful evidence and distinguish source findings from behavior you reproduced. Use a feature request for a new workflow and the [security policy](SECURITY.md) for private reports.

Use a Conventional Commit subject and PR title, such as `fix: preserve partial verification results`. Mark breaking changes with `!` in the title or a `BREAKING CHANGE:` footer. Explain the problem, the user-visible change, the checks that ran and any remaining verification gaps.

The human author reviews and owns the final diff, checks the verification evidence and fills in the author readiness checklist when the PR is ready for maintainer review.
