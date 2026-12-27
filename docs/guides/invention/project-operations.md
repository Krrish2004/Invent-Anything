# Project records, evidence and acceptance

IA can carry a requirement matrix, questions, acceptance results and authenticated REA evidence alongside the invention ledger. Your coding harness interprets the original requirements and decides whether the project meets them. All operations take an explicit absolute `workspace`. Call the names below over MCP or replace underscores with hyphens for the corresponding CLI command.

## CLI commands

Each command takes inline JSON, a request file or `-` for standard input. For example, run `ia get-project-context '{"workspace":"/work/project"}' --json`.

| Purpose                    | Commands                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Evidence and archives      | `attach-project-evidence`, `get-project-evidence`, `export-project-bundle`, `import-project-bundle`                   |
| Navigation                 | `get-project-context`, `project-session`, `reset-project-session`                                                     |
| Unknowns                   | `list-project-unknowns`, `record-project-unknown`, `update-project-unknown`, `verify-project-unknown`                 |
| Requirements and revisions | `build-requirement-ledger`, `evaluate-requirement-coverage`, `find-changed-requirements`, `compare-project-revisions` |
| Acceptance                 | `record-acceptance-checkpoint`, `list-acceptance-checkpoints`, `compare-product-versions`                             |

## Attach and share evidence

1. Analyze the authorized reference through REA MCP. Export a REA evidence bundle from that session.
2. Call `attach_project_evidence` with the local `bundle` path and a `reference` naming the source. IA authenticates the bundle, retains it by digest, and records the original location, reference and evidence IDs.
3. Retrieve an individual record with `get_project_evidence` and `evidence_id`. Supply `expected_revision` when a read must apply to a specific ledger revision.

Use `export_project_bundle` with a `destination` to preview the bundle. Pass `apply: true` to write it. The bundle contains the ledger and its build digests, architecture snapshot, event history, project records, open defects, attached evidence and available identities of declared tools. Export reports replay as `matched` or `absent`. A mismatching event log is refused. An export does not include implementation files or install tool binaries. Review bundled paths and evidence before sharing it.

Use `import_project_bundle` with a local `source` to validate the format, digest, replay and evidence associations. An optional `expected_sha256` pins the approved bundle. With `apply: true` the destination workspace retains the bundle under `.ia/project-bundles/`. Its live ledger is left intact. Use the returned `bundle_sha256` on supported reads to select the archive. An imported archive is a record of a project at a point in time. Reproducing its builds requires the source, dependencies, tools and execution environments.

## Navigate and resume

`get_project_context` returns the ledger revision, phase, next action, active claims and latest acceptance checkpoint. Set `view: "architecture"` for the architecture snapshot or `view: "node"` with a `node_id` for the detailed ledger node. For archives, active claims are unavailable.

`project_session` gets or sets a saved navigation selection. Call it with `action: "select"` and optionally `target_workspace`, `node_id`, `requirement_id` or `bundle_sha256`. The selection stays in the explicitly supplied workspace. It never changes which workspace another operation uses. Use `reset_project_session` to clear only the selection. Durable project records remain under `.ia/project-records.json` and authenticated evidence under `.ia/project-evidence/`.

## Track requirements and unknowns

Use `build_requirement_ledger` to save a versioned matrix. Give each row a stable `id`, original `source` citation, `obligation` and observable `acceptance` check. Add responsible `node_ids` and attached `evidence_ids`. Preserve exclusions and approved scope changes with `disposition` and `scope_reason`. Keep the original input and scope approval available to the harness. Use `expected_record_revision` for coordinated writes.

`record_project_unknown` records a question with links to requirements and nodes, prior searches, evidence, any input requested from the user, a resolution condition and a next step. `update_project_unknown` replaces its working details and reopens the question. `verify_project_unknown` records the host's assessment, supporting evidence IDs and the exact ledger revision checked. `list_project_unknowns` includes ledger blockers and open defects alongside authored questions. Changing the ledger revision or replacing the linked requirement matrix flags prior resolutions for recheck. Coverage also checks the retained evidence for current claims. If a retained file has changed, inspect the original export before restoring it.

`compare_project_revisions` replays two revisions and identifies changed decisions, knowledge, identity and builds. `find_changed_requirements` compares saved matrix versions by `from_record_revision` and optionally `to_record_revision`. `evaluate_requirement_coverage` reports missing node links, unresolved questions, stale checkpoints and current recorded passes. The acceptance record and the host's final delivery judgment remain separate.

## Handoff and measured acceptance

Use REA with the authorized test environment to capture, check or measure the actual user journey. Keep its authority, scenario, environment identity and limitations with the exported evidence. Attach that evidence to IA, then use `record_acceptance_checkpoint` with the current `expected_revision`. Supply the requirement IDs, workload, environment reference, execution scope, outcome, evidence IDs and any measured values with units. A passing or measured checkpoint needs at least one attached, observed or derived REA record. Label simulated runs and untested work as such.

`list_acceptance_checkpoints` returns those recorded observations. `compare_product_versions` reads one pair of named checkpoints from the live workspace or imported archives. It reports metric deltas for passing checkpoints with matching workload, execution scope, environment and units. Include an environment version or digest to make the comparison eligible. Verify the work against the original criteria through its public interface and record what remains untested. See the [product contract](../../specs/invention/autonomous-delivery/spec.md#ad-08--completion-is-a-product-claim) and [verification guide](invent-anything-ci.md).

## Use a REA test environment

1. Select an authorized environment with the user’s execution and capture limits. Where supported, use REA’s `start_build_computer`, `act_on_build_computer` and `close_build_computer`. Ensure cleanup also runs after cancellation.
2. If capture is authorized, use `record_build_consent`, `start_build_capture`, `mark_build_checkpoint` and `stop_build_capture` in REA. Keep the exact product version and test inputs.
3. Use `check_build_task` and `measure_build_task` where available. Export evidence, attach it to IA and record the outcome. Link each measurement to a workload and units. A failed or interrupted run leaves work open.
4. When permitted, retain the environment separately through REA’s `export_build_environment` or `export_environment_bundle`. Use REA’s environment-build, environment-compare and environment-serve commands where supported. IA’s project archive carries evidence and metadata. The host must arrange the actual environment and product binaries.
