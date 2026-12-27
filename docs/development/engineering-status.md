# IA 1.1.0 engineering status

The published `ia-agents@1.1.0` release has 47 built-in tools, nine guided prompts, seven resource templates and 66 primary CLI command names. The dated [REA comparison](../audits/2026-12-27-rea-comparison/README.md) describes an earlier build.

## Implementation and verification

| Area                                                            | What changed                                                                                                       | Evidence and limits                                                                                                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. [Discovery](../guides/invention/mcp-discovery.md)            | Full and progressive catalogs, five families, paging, activation and refresh                                       | Tested activation, exclusion, stale cursors, dynamic publication and restart. Clients that cannot refresh should keep the full catalog.                                                         |
| 2. [Guidance](../guides/invention/engineering.md)               | Startup instructions, section search and reading, shared CLI and prompt workflows                                  | Tested matching CLI and MCP results and rejection of unrelated cursors.                                                                                                                         |
| 3. [MCP and output](../guides/invention/tool-inventory.md)      | Scoped resources and argument completion, result schemas, CSV, TSV and retained UTF-8 pages                        | Checked schema conversion, SDK requests and a fresh Codex catalog. Other clients need their own compatibility checks.                                                                           |
| 4. [Lifecycle](../installation.md)                              | Setup plans, backup, rollback, diagnostics, config recovery, update and removal                                    | A temporary Linux home built IA and pinned REA from source, registered Codex and Claude Code, passed both MCP checks and removed managed links. Local fixtures test conflicts and npm failures. |
| 5. [Project handoff](../guides/invention/project-operations.md) | REA attachments, portable archives, saved selections and context                                                   | Tested preview, tampering, cross-workspace import and session reset. Archives require a separate product checkout and any external inputs.                                                      |
| 6. Unknowns                                                     | Questions, search history, user requests, independent next steps and rechecks                                      | Tests exercise resolution, revision changes and missing evidence. The host chooses references and assesses their relevance.                                                                     |
| 7. Changes and coverage                                         | Cited requirement versions, node changes, coverage and metric comparisons                                          | Tests exercise changes and stale writes. The host judges whether behavior drifted.                                                                                                              |
| 8. Acceptance                                                   | Checkpoints link product results to REA evidence, conditions and requirements                                      | Tested with controlled evidence fixtures. Live environment capture and platform-specific user journeys require separate qualification through REA.                                              |
| 9. [Release engineering](release.md)                            | Metadata, tarball smoke checks, local site, catalog generation, caching, fixtures, mutation and benchmark commands | Tested on Linux. Windows and Termux archive commands require target hosts. Duplication and unused-export reports are diagnostic. GitHub Actions remain disabled.                                |
| 10. Client routes                                               | Nine automatic routes and 31 manual definitions                                                                    | Config fixtures and a local Codex discovery check cover part of the matrix. Registration does not demonstrate an actual session in all 40 clients.                                              |

## Source installer qualification

A Linux install with a temporary home built both projects from source. The combined doctor reported healthy after Codex and Claude Code registration. The IA catalog had 47 tools and the pinned REA catalog had 303. Managed uninstall removed the active pair.

Windows Node.js 24.22.1 under Wine exercised command launchers, host registration, activation, rollback and uninstall. WinLibs compiled both source addons with verified headers. Their artifact checks and Node-API loads passed. Wine could not provide the Windows access-control proofs required by the production loaders. Native Windows and macOS installation still require end-to-end checks.

## Unreleased local specialists

The current checkout adds a disabled-by-default Linux specialist runtime. A configured, authenticated host session can expose five additional MCP controls. The host owns the originating conversation, tool execution, review and takeover. The coordinator manages authorized demonstrations, training and adapter releases. See the [operator guide](../guides/invention/specialists.md).

Local qualification exercised the assignment lifecycle with simulated host callbacks and model responses. Separate checks verified installed NOOA, DSPy and GEPA on synthetic inputs and ran LoRA training and adapter reload on a randomly initialized miniature Qwen model on CPU. The package smoke exercised the ordinary installation and default catalog.

A separate offline CUDA test on an RTX 4050 Laptop GPU loaded a two-shard random model with 1,611,321,984 base parameters and 15,384,576 trainable LoRA parameters. The test used the pinned processor with an empty Hub cache, 32 decoder layers and 176 projections. Ten text and PNG examples trained in 5.08 seconds with a peak PyTorch allocation of 3,428 MiB. The adapter survived switching and reloading. The frozen base checksum stayed identical.

In a synthetic burst of 100 assignments, the coordinator completed 300 of 300 shadow requests. The earlier busy-skip behavior completed 25 of 300. The retest used separate worker processes, scripted decisions and a synthetic host. Teacher assignments finished in 1.94 seconds and the queue drained by 9.33 seconds. These observations measure the scheduler on this workload. They do not predict pretrained model throughput.

Full Qwen3.5-4B GPU execution, live continuation in Codex and Claude Code, and production token savings remain open. The [release checklist](release.md#qualify-the-optional-specialist-runtime) documents the reproduction commands.

## Reproduce the checks

Use [release qualification](release.md) for the commands and the [delivery checklist](../specs/invention/autonomous-delivery/tasks.md) for open demonstrations. The source installation check used Node.js 24.22.1 and REA commit `5dbc997d69e60b9b6b4578e7109ab53841825516` (7.1.0). A separate automation check used the local REA checkout, scripted coding answers and real Rust compilation. The test exercised two tools and a retry. Another test verified discovery after restart and reuse. These runs do not establish performance on a large production application or independent delivery by a live coding agent.

## Local results on 27 December 2026

The Linux test run passed 7,141 tests across 611 files. After the last setup, cache and project-record changes, the focused run passed 106 tests across 20 files. Type checking and lint completed with warnings. The three isolated mutation checks detected all three intended faults. A generated 512-row project passed export and import preview. A second live source installation used interactive approval. Repeating registration preserved both host configuration files byte for byte. Uninstall removed both launcher links. The 2,300-file npm archive passed offline installation, CLI startup and MCP inventory checks.

### Guidance lookup benchmark

`npm run benchmark:catalog` searched for “architecture first” and read the same section under both profiles. The table reports medians over five fresh server processes per profile on Node.js 24.22.1. Each process repeated the lookup three times with its catalog loaded. Cold measurements include initialization, listing pages, discovery and refresh where applicable. Operating system caches remained warm.

| Measurement                                  |        Full |    Hot-cold |
| -------------------------------------------- | ----------: | ----------: |
| Estimated cold context tokens                |     311,077 |      72,582 |
| Estimated warm context tokens                |         718 |         718 |
| Cold elapsed time                            |    1,272 ms |    1,024 ms |
| Warm elapsed time                            |     5.03 ms |     5.31 ms |
| Server CPU for one cold and three warm tasks |    1,650 ms |    1,380 ms |
| Peak server RSS                              | 310,400 KiB | 289,588 KiB |

The estimate counts instructions, schemas, arguments and one structured copy of each result. The benchmark made no model calls. Actual billed tokens and aggregate process-family memory were unmeasured. Other workflows can require different tools and more refreshes. Full discovery remains the compatibility default.
