# Autonomous delivery verification checklist

Use this checklist with the [product contract](spec.md). A checked box has implementation evidence at the indicated scope. An unchecked box remains open even if a narrower demonstration works.

- [x] AD-01 · List and render nine guided workflows with matching CLI, MCP tool and native prompt results. The boundary tests in `tests/boundary/cli/guidedWorkflows.test.ts` check discovery, tool references, input validation and workspace preservation.
- [x] AD-01 · Accept goal, paper or SRS context in the guided MCP prompt. The host reads the original document.
- [ ] AD-01 · Verify automatic requirement extraction and traceability on a complete research paper and an independent SRS, including exclusions and conflicting requirements.
- [x] AD-02 · Persist architecture-first mode, replay it, project revisioned architecture and gate builder workflows on design readiness.
- [ ] AD-02 · Verify that every host-authored architecture and acceptance record is present and current across arbitrary projects.
- [x] AD-03 · Validate cited evidence against exported REA bundles and support recursive decomposition, explicit blockers and reopened decisions.
- [x] AD-03 · Check the guided instructions for host-led reference selection, requests for unavailable software, parallel progress and resumption with user-supplied evidence.
- [ ] AD-03 · Demonstrate independent selection and research of suitable real reference software for a novel multi-module goal, with experiments for remaining gaps.
- [x] AD-04 · Ask a configured agent for coverage of the entire tree and reject incomplete node inventories. The agent still judges semantic coverage.
- [x] AD-05 · Exercise recursive tool discovery, real REA analysis, failed-candidate repair, Rust compilation, workload comparison, publication and reuse with deterministic agent answers. See `scripts/verify-tool-automation.mjs`.
- [ ] AD-05 · Qualify discovery and optimization with a live coding agent and a substantial real application, including resource comparisons and untested edge cases.
- [x] AD-06 · Exercise IA build submission, integration and verification on bounded examples.
- [ ] AD-06 · Deliver a complete nontrivial product from each input class with its generated tools through the public interfaces.
- [ ] AD-07 · Demonstrate interruption, resumption and independent progress through all stages of a long project without silent loss or duplicated work.
- [ ] AD-08 · Demonstrate clean installation, full original acceptance coverage and honest refusal of a false completion on those projects.

## Evidence required to close a task

Record the tested revision, input, provider and model, authorization and resource limits, commands, results, retained evidence and known exclusions. A fixture test covers its workflow only. It does not establish autonomous judgment. Reopen items when a regression or changed assumption invalidates their evidence.

## Engineering harness qualification

- [x] Compare all 303 research tools, six prompts and the evidence template through the direct and IA launchers. Verify cold discovery, real JavaScript evidence export and Rust tool reuse. See the [integration record](../../../development/capabilities.md).
- [x] Exercise Sculta-Pipe strict evaluation, persistent edits, rollback, critique and journaling via IA. Verify the browser engine offline with Chromium. See the [verification commands](../../../development/release.md).

Track adapter, installation, release and project-record checks in the [implementation matrix](../../../development/engineering-status.md). These checks exercise the harness. Keep the project-scale demonstrations above open until their own evidence is available.
