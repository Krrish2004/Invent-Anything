# Security policy

## Report a vulnerability

Use **Report a vulnerability** in the repository's **Security** tab to contact the maintainers privately. Include the IA version, affected CLI command or MCP tool, expected authority boundary, observed result and any useful reproduction steps. Redact credentials, proprietary files and other private data.

## Execution and data boundaries

IA runs under the account that launches it. Test, planner, builder, reviewer, emulator and generated tool commands can access resources available to that account. Use trusted workspaces and review the commands and agent configuration before enabling execution. Tool Creator automation requires explicit execution approval and permission to run generated code. Temporary workspace copies help control file changes and concurrent verification. Use an OS-level sandbox if a workload requires security isolation. See the [Tool Creator guide](docs/guides/invention/tool-creator.md).

Ledgers, event logs, evidence bundles, briefs and command output can contain project data. Review their contents before sharing them. Provider-backed workflows may send relevant brief contents to the configured provider. The coding harness chooses the input and evidence it passes between IA and REA or a model provider.

Report unexpected execution, writes outside the authorized workspace, loss of ownership or verification integrity, and disclosure of credentials through the private channel.
