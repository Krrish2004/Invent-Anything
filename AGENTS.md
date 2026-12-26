# Repository guidelines

## Product mission and completion

Read [the IA product contract](docs/specs/invention/autonomous-delivery/spec.md), its [implementation map](docs/specs/invention/autonomous-delivery/plan.md) and [verification checklist](docs/specs/invention/autonomous-delivery/tasks.md) before changing IA. Preserve AD-01 through AD-08. Keep architecture, REA evidence, lightweight tooling and original acceptance criteria connected. Return to the parent project after provisioning. Continue until the requested product passes its original acceptance checks or the remaining work has a concrete blocker. Record evidence before closing a checklist item.

## Model selection and delegation

For design, architecture, ambiguity and trade-offs, use GPT-6.3 Astra Medium in Codex or Fable in Claude Code. For implementation, testing, documentation and verification, use GPT-6.2 Sol Medium in Codex or Opus 5.6 in Claude Code. Use the design setting to settle decisions in mixed tasks and the implementation setting to carry out the agreed work.

Set the auto-compaction threshold to 400,000 tokens for each new or resumed session and each delegated agent when the harness supports it. Delegate independent work in parallel where supported, assign file ownership, and coordinate expensive checks. Keep project memory separate and treat it as historical context.

## Product and authority

REA is a required research dependency of IA. The coding host uses REA MCP to investigate reference implementations and exports evidence for IA. Preserve this boundary. After architecture review and before building the product, use Tool Creator for missing agent tools. Reuse existing tools, prefer standalone Rust, and require verified behavior and measured resource budgets for publication.

IA provides the engineering workflow for software invention. Keep decomposition, file ownership, verification and evidence semantics consistent across the CLI and MCP. Distinguish observed, derived and inferred claims. Preserve partial results, caller inputs, and explicit uncertainty at boundaries.

MCP operations and CLI commands may run test or agent commands under the local account. Apply operations only when callers grant the authority the operation requires. Preserve preview behavior, workspaces, ownership and durable ledgers across failures. Get a maintainer scope decision before integrating capabilities that expand execution, mutation or external side effects.

## Architecture

Keep adapters thin and reuse application workflows. Interpret boundary data once, using named contracts and explicit results for expected failures. Reuse process supervision and filesystem identity checks. Keep ownership proofs separate from validity and clean up only resources the operation owns. Retain enough state to retry failed cleanup.

Fix the producing boundary when a bug exposes duplicate interpretation or unclear ownership. Check sibling CLI and MCP operations for the same failure. Preserve compatibility with existing ledgers and verify advertised MCP schemas following SDK conversion. Avoid speculative complexity without a concrete failure case.

Optimize agent context first, then repeated work, then resource usage. Keep detailed evidence accessible with summaries, paging or retained records where available. Measure performance when a change targets it or a concrete regression warrants it.

## Development

Use the pinned versions in `.nvmrc` and `package.json`. Install with `npm ci`, build with `npm run build`, run static checks with `npm run check:fast`, and run tests with `npm test`. Verify behavior through the public CLI or MCP when feasible. For lifecycle changes, cover cancellation at the applicable stages, ownership, cleanup retry and partial outcomes. Report which checks ran and distinguish fixture coverage from verified external-provider behavior.

Keep generated build output, credentials, local ledgers and dependency directories out of Git. Use Conventional Commit subjects and PR titles. Describe the change, verification and limitations. A human owner reviews the final diff and completes the PR readiness checklist.
