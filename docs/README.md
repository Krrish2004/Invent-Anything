# Invent Anything documentation

IA helps a coding agent turn a goal, paper or specification into tested software. It keeps design decisions, research citations and test results in the project workspace. You can resume from the last recorded state and see which decisions still need evidence.

[![The IA workflow from design through verification, with failed checks returning to the affected design.](media/workflow.png)](media/workflow.png)

## Get started

1. [Install IA](installation.md) and check the engineering and research servers.
2. [Run Pulse](guides/invention/pulse.md) to follow a small CLI from reference analysis to its first passing tests.
3. [Choose a guided workflow](guides/invention/invent-anything.md) for your own project, or [work from the terminal](guides/invention/invent-anything-from-a-name.md).

## Find the right interface

| I want to…                                               | Start here                                                                                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Plan modules, interfaces and acceptance tests            | [Architecture and research loop](architecture/README.md)                                                                        |
| Find the right tool or load a smaller catalog            | [Engineering inventory](guides/invention/tool-inventory.md) · [MCP discovery](guides/invention/mcp-discovery.md)                |
| Study a reference or model a part                        | [Embedded REA and Sculta-Pipe](guides/invention/embedded-research.md)                                                           |
| Create and benchmark a missing operation                 | [Tool Creator](guides/invention/tool-creator.md)                                                                                |
| Inspect settings, search guidance or retain a CLI result | [Coding sessions](guides/invention/engineering.md)                                                                              |
| Continue after an interruption or compare revisions      | [Project records](guides/invention/project-operations.md)                                                                       |
| Adopt a codebase or reuse a dependency                   | [Project growth](guides/invention/invent-anything-growth.md) · [Reuse and prior art](guides/invention/invent-anything-reuse.md) |
| Build a systems project                                  | [Systems guide](guides/invention/invent-anything-systems.md)                                                                    |
| Review acceptance coverage or produce JUnit reports      | [Software recipes](guides/invention/software-recipes.md) · [CI verification](guides/invention/invent-anything-ci.md)            |

## Release and development

The [1.2.0 candidate](development/engineering-status.md) packages IA, REA 7.1.0 and the Sculta-Pipe launcher. See the [capability audit](development/capabilities.md) for tested behavior and platform limits. Maintainers can follow [release qualification](development/release.md) to reproduce the checks and figures.

The [product contract](specs/invention/autonomous-delivery/spec.md), [implementation map](specs/invention/autonomous-delivery/plan.md) and [verification checklist](specs/invention/autonomous-delivery/tasks.md) define what counts as a completed delivery.

## Historical reference

The [original specification](specs/invention/invent-anything/spec.md) and [v23 design](specs/invention/invent-anything-v23/spec.md) describe earlier versions. The [December 2026 comparison](https://github.com/Krrish2004/Invent-Anything/blob/main/docs/audits/2026-12-27-rea-comparison/README.md) captures the catalogs before integration.
