# IA 1.2.0 engineering status

The local `ia-agents@1.2.0` candidate packages IA, embedded REA 7.1.0 and the Sculta-Pipe launcher. The [capability audit](capabilities.md) lists their catalogs, traces the 22 historical capabilities and records the integration checks. See [release qualification](release.md) to build and test an archive.

## Implementation and verification

| Area                 | What IA provides                                                                                  | Evidence and limits                                                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery            | Full and progressive catalogs, family activation and paging                                       | Tests cover activation, exclusions, stale cursors, dynamic publication and restart. [MCP discovery](../guides/invention/mcp-discovery.md)                                                                                                     |
| Guidance             | Searchable instructions and shared CLI, MCP tool and native prompt workflows                      | Tests check matching CLI and MCP output and reject unrelated cursors. [Coding session guide](../guides/invention/engineering.md)                                                                                                              |
| MCP and output       | Scoped resources, argument completion, result schemas, CSV, TSV and retained UTF-8 pages          | Checks cover schema conversion, SDK requests and local Codex discovery. [Tool inventory](../guides/invention/tool-inventory.md)                                                                                                               |
| Lifecycle            | Setup, backup, rollback, diagnostics, configuration recovery, update and removal                  | Linux qualification exercises clean installation and startup. Fixtures cover conflicts and npm failures. [Installation](../installation.md)                                                                                                   |
| Project handoff      | Authenticated evidence attachments, portable project records and saved selections                 | Tests cover preview, tampering, cross-workspace import and session reset. Reproducing builds requires the product checkout and any external inputs. [Project operations](../guides/invention/project-operations.md#attach-and-share-evidence) |
| Unknowns             | Questions, prior searches, user requests and conditions for resumption                            | Tests exercise resolution, revision changes and missing evidence. The host selects references and assesses relevance. [Requirements and unknowns](../guides/invention/project-operations.md#track-requirements-and-unknowns)                  |
| Changes and coverage | Cited requirement versions, coverage findings, node comparison and metric deltas                  | Tests exercise revision guards and stale records. The host evaluates changes to the meaning of requirements. [Software recipes](../guides/invention/software-recipes.md)                                                                      |
| Acceptance           | Checkpoints link product results to REA evidence, requirements and execution scope                | Controlled evidence fixtures cover the records. Live product journeys need qualification on the target environment. [Measured acceptance](../guides/invention/project-operations.md#handoff-and-measured-acceptance)                          |
| Release engineering  | Metadata, archive checks, reproducible fixtures, catalog benchmarks and a local verification gate | Linux checks cover the archive path. Windows and Termux archives require testing on their target hosts. [Release qualification](release.md)                                                                                                   |
| Client routes        | Nine automatic registration routes and 31 manual definitions                                      | Configuration fixtures and local Codex discovery cover part of the matrix. End-to-end sessions in the other clients require independent checks. [Connect your clients](../installation.md#connect-your-clients)                               |

## Linux candidate checks

On 28 December 2026, the Linux checks used Node.js 24.22.1 and npm 11.16.0. An isolated global install of 1.1.0 previewed and applied the 1.2.0 archive. Both MCP services reported healthy after the upgrade. Catalog checks found 303 research tools in full mode and five at startup in progressive mode. The [Pulse walkthrough](../guides/invention/pulse.md) passed five tests using a synthetic input. The browser check exercised Sculta geometry changes and rollback in Chromium.

## Qualification boundaries

Native Windows and macOS installation, live execution across the optional REA providers, and delivery of substantial projects by a live coding agent remain open. Earlier Windows launcher, registration, rollback and addon checks ran under Wine with Node.js 24.22.1. The Windows loaders could not obtain their required access-control proofs in that environment. [Autonomous delivery checklist](../specs/invention/autonomous-delivery/tasks.md)

## Historical checks

The 27 December 2026 Linux baseline passed 7,141 tests across 611 files. A focused run after setup, cache and project-record changes passed 106 tests across 20 files. Three isolated mutation checks detected their intended faults. A synthetic 512-row project passed export and import preview. Repeated source installer registration preserved the Codex and Claude Code configuration files byte for byte, and uninstall removed the managed launcher links. The [dated comparison](https://github.com/Krrish2004/Invent-Anything/blob/main/docs/audits/2026-12-27-rea-comparison/README.md) describes the earlier build.

## Guidance lookup benchmark

This historical benchmark describes the 27 December 2026 build. `npm run benchmark:catalog` searched for “architecture first” and read the same section under both profiles. The table reports medians over five fresh server processes per profile on Node.js 24.22.1. Each process repeated the lookup three times with its catalog loaded. Cold measurements include initialization, listing pages, discovery and refresh where applicable. Operating system caches remained warm.

| Measurement                                  |        Full |    Hot-cold |
| -------------------------------------------- | ----------: | ----------: |
| Estimated cold context tokens                |     311,077 |      72,582 |
| Estimated warm context tokens                |         718 |         718 |
| Cold elapsed time                            |    1,272 ms |    1,024 ms |
| Warm elapsed time                            |     5.03 ms |     5.31 ms |
| Server CPU for one cold and three warm tasks |    1,650 ms |    1,380 ms |
| Peak server RSS                              | 310,400 KiB | 289,588 KiB |

The estimate counts instructions, schemas, arguments and one structured copy of each result. The benchmark made no model calls. Actual billed tokens and aggregate process-family memory were unmeasured. Other workflows can require different tools and more refreshes. Full discovery remains the compatibility default.
