# Contributing to Invent Anything

IA helps coding agents decompose, build, test and verify software through a shared CLI and MCP workflow. Contributions that improve those workflows, evidence quality, compatibility and usability are welcome. Discuss changes to execution, mutation or other side effects with the maintainer before substantial integration work.

## Development

Use the Node.js and npm versions in `.nvmrc` and `package.json`.

```sh
npm ci
npm run build
npm run check:fast
npm test
```

Run `node scripts/ia.mjs --help` to exercise the checkout's CLI. When changing a shared workflow, check its CLI and MCP contracts as applicable. Prefer public entry points for regressions. Keep equivalent fixture runs separate from checks against real providers, toolchains or emulators in the validation notes.

Put current user instructions in [the guides](docs/README.md). The versioned specifications record design and historical acceptance scope. Keep local `.ia/` state, generated artifacts and credentials out of commits.

## Issues and pull requests

Open a bug report with the command or tool name, platform, version, expected behavior and observed result. Include the smallest useful evidence and distinguish source findings from behavior you reproduced. Use a feature request for a new workflow and the [security policy](SECURITY.md) for private reports.

Use a Conventional Commit subject and PR title, such as `fix: preserve partial verification results`. Mark breaking changes with `!` in the title or a `BREAKING CHANGE:` footer. Explain the problem, the user-visible change, the checks that ran and any remaining verification gaps.

The human author owns the final diff and validates its evidence. Complete the author readiness checklist yourself when the PR is ready for maintainer review.
