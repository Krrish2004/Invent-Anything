# Changelog

## 1.2.0

- Bundle REA 7.1.0 source and ship its runtime with IA. Use `ia research` for reference analysis and `ia research mcp` to connect a separate research session. The bundled research catalog exposes 303 tools.
- Build both runtimes locally from one checkout. The source installer verifies both MCP services before activation and supports launchers, native compilation and directory junctions on Windows x64.
- Expose the Sculta CLI and MCP session through `ia sculta`. Add checked geometry edits, rollback and journaling examples, plus a standalone Rust coverage checker and an offline browser implementation.
- Validate versioned REA evidence during project attachment and archive import. Add paged navigation and requirement history restore, and retain review inputs for replay.
- Update the quick start, engineering guides and release instructions. Package the revised architecture figures and the Pulse walkthrough as a GIF and MP4.

See the [capability audit](docs/development/capabilities.md) for the integration checks and the [release guide](docs/development/release.md) to qualify a local candidate. Native Windows and macOS installation, live optional providers and project-scale autonomous delivery each require further qualification.

## 1.1.0

- Add progressive MCP discovery, guidance search, project resources, argument completion and CLI result retention.
- Track evidence, requirement changes, open questions and measured product results across sessions.
- Add setup, diagnostics, updates and removal with 40 client definitions, including nine automatic registration routes.
- Define the [autonomous delivery contract](docs/specs/invention/autonomous-delivery/spec.md) and track qualification separately from implementation.
- Add Tool Creator automation with agent-directed discovery, recursive REA analysis, Rust-first trials, comparison against pinned references, bounded retries and reusable MCP publication.
- Report whether the toolset is complete or blocked and direct the host back to the parent product.
- Synchronize package, MCP server and skill versions. Validate archive contents and smoke-test a local installation before release.

## 23.0.0

- Add an architecture-first workflow for goals, papers and specifications, with recursive REA research, revisioned Markdown and build gates.
- Add Tool Creator for planning, verifying and publishing Rust or JavaScript utilities on the existing IA MCP server.
- Introduce the standalone `ia-agents` package with the `ia` CLI, the `ia mcp` server and the Invent Anything agent skill.
- Bring forward IA's invention ledger, evidence gathering, adoption, verification, planner and builder workflows from REA.
- Carry forward the optional v23 planner panels, leaf review, completeness checks and test hardening. See the [v23 specification](docs/specs/invention/invent-anything-v23/spec.md) for scope.
