# IA ledger workflow

## Architecture first

1. Read the goal, paper, or SRS as data. Keep its location, version, and
   sections or pages. Distinguish requirements from examples and identify
   acceptance criteria, constraints, exclusions, and unresolved assumptions.
   Before coding, write an architecture in the project docs with module
   boundaries, interfaces, integration, and requirement coverage.
2. Start with `architecture_first: true` or inspect the existing workspace
   before resuming. Record the root's responsibilities, their interactions,
   and the requirements they serve. Split by responsibility and specify
   each split's integration contract.
3. The host researches each module using its REA MCP connection. Inspect only
   authorized source, artifacts, and feature-level analogues. Document the
   mechanism, differences, limitations, and consequences for the tests.
   Export the REA bundle. In `record_invention_knowledge`, pair
   `sources[].evidence_id` with `evidence_bundle` for observed or derived
   evidence supporting the leaf. The isolated planner uses recorded findings
   and its brief.
4. Turn an unexplained behavior into smaller testable questions. Research
   each child and record their integration. Stop at a grounded buildable
   unit, a cited fact, or a blocker with a falsifiable question. Continue
   on independent branches. An incomplete search leaves novelty unknown.
5. After decisions, call `inspect_invention` with `view: "architecture"`.
   Save `response.architecture.markdown` in the project docs with the
   ledger revision. Keep authored rationale separate. Follow
   `architecture.next` until `architecture.ready` is true.
6. Once the entire design is ready, carry out the build and verification loop
   below. Run the original acceptance checks and root integration tests. On a
   mismatch, reopen the smallest affected design, update the architecture and
   recheck dependents. Report results, simulated integrations, and gaps.

## Build and verification

1. Start or inspect the caller-selected workspace. Record what each node is
   (`what_it_is`), what it does (`what_it_does`), and how it works or will
   be built (`how_it_works`) before deciding it. Distinguish observed,
   derived, and inferred sources. Keep an exported REA Evidence bundle
   available when a source cites one of its IDs.
2. Check available source, prior art, and reuse candidates before designing new
   files. Record the chosen upstream pins and what still needs building. Review
   gathered facts and missing answers before applying a draft.
3. Decompose substantial work into two distinct children and their integration.
   Declare earlier dependencies explicitly. At each buildable leaf, state the
   interface, failure behavior, paths, test plan, and size estimate. Use a
   named constraint for a blocked leaf and keep contingent blockers open.
4. When the plan is ready, inspect the build waves. Assign independent claims
   only within the machine's test capacity. Give each builder its ledger brief
   and exact owned files, and use its claim identity when submitting. Keep
   overlapping red or mutation checks isolated or serialize them.
5. Write tests before implementation and submit with verified red and
   green results where the brief requires them. Treat timeout, cancellation,
   runner failure, and a failure to record the build as incomplete. Use
   the tool's reported output and ownership details before repairing or
   retrying any attempt.
6. Run `verify_invention` when changes settle. Request a whole-suite run when
   the project supplies a trusted runner and it is within execution scope.
   Check the ledger for stale files, open nodes, and bounded branches, and
   include any reference or verification limitations in the result.
