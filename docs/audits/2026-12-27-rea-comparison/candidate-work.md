# Candidate IA work from the REA comparison

These are proposals in suggested order. Names below are illustrative. Only the [live inventory](inventory.csv) records what was present in the audited builds. Use the [feature map](feature-map.csv) for the detailed comparison. The proposals do not authorize implementation or change the original delivery criteria.

## 1. Tool discovery and families

- Offer full and progressive catalogs, family filters and `discover_tools` for installed Tool Creator tools. Preserve the original tool names and schemas on activation. Never expose an excluded family through search.
- Add catalog paging, startup and discovery budgets, diagnostic timings and tests of refresh behavior. Keep a full listing for clients without refresh support.
- Verify initial and follow-up discovery, publication, restart and reuse. Measure tokens and latency for the complete task before claiming savings.

## 2. Startup instructions and searchable guidance

- Supply short MCP startup instructions covering the original objective, architecture-first work, REA evidence, expected revisions and returning to the parent project.
- Consider `search_guidance`, `read_guidance_section` and `ia guidance` for targeted access to installed instructions, examples, errors and recovery guidance.
- Keep the existing nine prompts and `guided_workflows` as the shared entry point. Test that returned guidance matches the installed version and preserves the host's decision-making role.

## 3. Resources, completions and output contracts

- Consider read-only resources such as `ia://project/architecture`, `ia://project/requirements`, `ia://project/progress`, `ia://node/{id}`, `ia://evidence/{id}`, `ia://tools/{id}` and `ia://verification/latest`. Resolve each within an explicitly selected workspace and revision.
- Complete workspace-scoped prompt arguments for node, evidence, tool and artifact identifiers. Retain shell completions, existing schema profiles, response limits, progress notifications, cancellation and live registration.
- Verify generated input and output schemas in real clients. Review output schemas for `tool_creator`, `torrent_find` and `torrent_download`. Consider CSV, TSV, column selection, paged outputs and explicit retention controls alongside current filters, token windows and JSON lines.

## 4. Installation, configuration and diagnostics

- Evaluate `npx ia-agents@latest setup`, `ia setup`, `ia doctor`, `ia update`, `ia uninstall`, `ia config`, `ia capabilities` and `ia providers`. Retain `ia mcp doctor` for protocol checks.
- Cover interactive and accessible setup, client detection, previews, backups, existing registrations, owned-file cleanup, verified updates, rollback and version-aware plugin launchers. Check both IA and REA plus configured runners and registry permissions.
- Separate project settings from user defaults. Possible MCP counterparts to REA's settings tools are `inspect_engineering_settings` and `update_engineering_settings`. Show effective values and their origin.
- Test fresh install, repeat install, configuration conflicts, partial failures, recovery and removal without losing unrelated user settings.

## 5. Portable project and evidence records

- Map REA's bundle export, import and retrieval to potential `export_project_bundle`, `import_project_bundle` and `get_project_evidence` operations. Keep evidence identity, source digests, requirements, architecture snapshots, tool identities, builds, results and limitations linked.
- Keep historical source intake and analysis in REA. IA can retain the immutable reference location and exported bundle association. The frontier model chooses sources and asks the user for unavailable required material.
- Build navigation on the existing workspace ledger. Consider `get_project_context`, `project_session` and `reset_project_session` for explicit session state, active claims, last checkpoints and cross-workspace selection. Preserve durable records on session reset.

## 6. Unknowns and resolution

Consider `list_project_unknowns`, `record_project_unknown`, `update_project_unknown` and `verify_project_unknown`. Reuse existing blockers and defects. Associate questions with affected requirements, reference searches, requests to the user, evidence, resolution conditions and next steps. Test interruption, resumption, independent progress and reopening after evidence changes.

## 7. Revision comparison and requirement coverage

Consider `compare_project_revisions`, `compare_product_versions`, `find_changed_requirements`, `build_requirement_ledger` and `evaluate_requirement_coverage`. Reuse IA's history, impact, digest, bill of materials, defects and report views. Expose missing links and changed evidence. Codex or Claude Code decides whether a change represents architectural drift or the finished product satisfies the original request.

## 8. Execution environments and acceptance checkpoints

Review REA's existing operations before adding IA equivalents.

| REA operations                                                                               | Potential use in product delivery                                       |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `start_build_computer`, `act_on_build_computer`, `close_build_computer`                      | Prepare, interact with and close an authorized product test environment |
| `record_build_consent`, `start_build_capture`, `mark_build_checkpoint`, `stop_build_capture` | Preserve execution authority, user journeys and reproducible milestones |
| `check_build_task`, `measure_build_task`                                                     | Record task outcomes and comparable performance measurements            |
| `export_build_environment`, `export_environment_bundle`                                      | Retain a portable test environment with provenance                      |
| `environment-build`, `environment-compare`, `environment-serve`                              | Reproduce and compare test environments                                 |

Keep the distinction between replaying the ledger and reproducing a working product. Record which real integrations were exercised, which were simulated and which remain untested.

## 9. Release and developer infrastructure

- Reconcile package and source versions, metadata, skill and plugin manifests, registry identity and release contents. Test clean npm installation and startup before publishing. Consider shrinkwrap, license generation, notices, Windows portable packaging and Termux builds.
- Review generated tool catalogs, error schemas, documentation checks, a public documentation site, release notes, changelog maintenance, dependency checks, duplicate and dead-code detection, build caching, repository mutation testing, fixture generation, catalog evaluations and live integration checks.
- Review maintainer skills for tool design, optimization, changelogs and test auditing. IA already has planner, builder and verifier definitions, plugin manifests, and pre-commit and pre-push hooks. Git hooks, agent instructions and GitHub Actions serve different purposes.
- Keep GitHub Actions disabled. The [repository path index](repository-paths.csv) records workflow files for comparison, including 35 in local REA and 44 in the inspected public tree. The [script matrix](release-scripts.csv) records local and release tasks without installing them.

## 10. Client integrations

Review all [38 additional client definitions](quick-reference.md) beyond Codex and Claude Code, including Cursor, which already has IA plugin metadata. Distinguish automatic configuration, plugin installation and manual registration. Verify each supported client on its applicable platform and preserve existing configuration.

## Capabilities that remain in REA

The [complete name inventory](quick-reference.md) includes all analysis families and REA-only prompts, even where a port would duplicate the dependency. Keep analysis engines, artifact interpretation, provider-specific sessions and evidence generation in REA. Prefer consuming their results through the host. Adding an IA tool requires a distinct engineering need.
