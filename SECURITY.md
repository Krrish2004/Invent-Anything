# Security policy

## Report a vulnerability

Use **Report a vulnerability** in the repository's **Security** tab to contact the maintainers privately. Include the IA version, operation, expected authority boundary, observed result and any useful reproduction steps. Redact credentials, proprietary files and other private data.

## Execution and data boundaries

IA runs under the account that launches it. A test, planner, builder, reviewer or emulator command can access resources available to that account. Use trusted workspaces and review the commands and agent configuration before enabling execution. Temporary workspace copies help control file changes and concurrent verification. Use an OS-level sandbox if a workload requires security isolation.

The ledger, event log, evidence, brief files and command output can contain project data. Review their contents before publishing or attaching them to an issue. Provider-backed workflows may send relevant brief contents to the configured provider.

Report unexpected execution, writes outside the authorized workspace, loss of ownership or verification integrity, and disclosure of credentials through the private channel.
