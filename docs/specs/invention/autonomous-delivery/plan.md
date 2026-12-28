# Implementation map

The [product contract](spec.md) defines the objective. The [architecture](../../../architecture/README.md) describes how the host, IA and REA cooperate.

| Stage | Current owner                                                                              | Durable evidence                                               | Next action                           |
| ----- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------- |
| AD-01 | Host and `invent_anything`                                                                 | Source index and acceptance matrix in project docs             | Start or resume the IA ledger         |
| AD-02 | Host and `inspect_invention` architecture view                                             | Design rationale and revisioned Markdown                       | Identify unresolved mechanisms        |
| AD-03 | Coding host for search and user requests, REA for analysis, IA for citations and decisions | Bundle, citations, design tree and decisions                   | Research children until grounded      |
| AD-04 | Tool Creator discovery                                                                     | Node dispositions and dependency plan                          | Reuse or design required tools        |
| AD-05 | Tool Creator, child ledger, benchmark and registry                                         | Trial files, tests, reports and digest-pinned registry entries | Invoke tools and return to the parent |
| AD-06 | Coding host, dispatch and submission                                                       | Source, tests, builds and integration results                  | Verify original acceptance criteria   |
| AD-07 | Host and IA ledger                                                                         | Revision, open work, blockers and next operation               | Resume independent or reopened work   |
| AD-08 | Host, project runner and `verify_invention`                                                | Acceptance matrix, verification, reproducible delivery         | Report actual outcome                 |

## Workflow access

Define each workflow once in `src/contracts/promptContracts.ts`. The MCP prompt handler uses those definitions directly. The CLI and MCP discovery tool share `src/application/GuidedWorkflowAccess.ts` for listing, validation and rendering. Keep phase instructions shared so a resumed module follows the same research and acceptance rules as a new invention.

## Required project records

Keep these records in the target project's docs. Names may follow that project's conventions. Store generated snapshots separately from authored rationale.

- **Input and acceptance matrix** with requirement ID, original citation, acceptance check, target, owner, status and evidence.
- **Architecture** with a section for each module's purpose, interface, dependencies, researched analogues, mechanism, evidence, implementation recipe, edge cases and proof of correctness.
- **Toolset** with each operation, decision to reuse or build, baseline, input corpus, fidelity expectations, budgets, measurements, registry identity and limitations.
- **Delivery and resume log** with tested revision, commands and results, failures, open work and the next permitted action.

## Related audits

See the [IA and REA comparison](https://github.com/Krrish2004/Invent-Anything/blob/main/docs/audits/2026-12-27-rea-comparison/README.md) for the measured feature inventory and candidate improvements. The comparison preserves the boundary between IA engineering operations, REA analysis and coding-host judgment.

## Integration order

Keep old ledgers readable. Make the architecture-first prompt the route for new research-led projects. Use a separate research session or supplied evidence bundle for each approved reference. Route verified tooling through the same CLI and MCP workflows. Keep the host responsible for inputs and decisions that IA cannot observe. Advance automation by converting those decisions into tested contracts, starting with the outstanding checks below. Do not label an unfinished stage as automated.

See the [verification checklist](tasks.md) and [Tool Creator guide](../../../guides/invention/tool-creator.md).

Use the [project record template](project-record.md) to track a new delivery.

## Engineering support in IA 1.1.0

IA ships the research source in `research/`. The IA launcher selects the embedded REA entrypoint or its managed release sibling. Versioned evidence goes through that runtime's reader. The IA reader handles prior unversioned bundles. The [capability audit](../../../development/capabilities.md) records the source baseline, package routes and tested engines.

See the [implementation and verification matrix](../../../development/engineering-status.md) for the ten workstreams. Keep reference analysis, provider sessions and environment execution in REA. The coding host transfers exported evidence to IA and uses the current workspace and revision to connect design, tool provisioning, implementation and product checks.
