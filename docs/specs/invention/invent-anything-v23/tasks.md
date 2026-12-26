# IA v23 tasks

Spec: [spec.md](spec.md)

Nothing of v23 has been compiled, linted, tested or run. The code was written while running anything on the machine was forbidden, so no box below is ticked. "Written, not run" in a box means that the file is on disk and was checked by reading only. "Not written" means that the file was not on disk when this file was written; the wave plan says what it will hold. A box is ticked only after its tests and the gates ran, with the measured result and the `ia-archive/...` path beside it. Real runs go through the capped scripts in `ia-archive/run`. Persisted schemas stay lenient and new checks run only where new data is made (never in event replay or adoption). Tests for `src/cli` live in `tests/boundary/cli`.

State on 2026-11-27, when this file was written: the wave made new files only and changed no existing file. Five of its twelve items were on disk (27 files, tests included): the agent run, the answer schemas, the reviewer config and briefs, the panel domain and the hardening domain. The other seven were planned in `ia-archive/v20-plan/waves/V23.json` and not on disk yet. Their files are listed below under "Not written". The integration pass moves them to "Written, not run" here (request 1 of `ia-archive/v20-plan/items/v23-spec-docs.md`); the engineers of the wave change no existing file, this one included. Each item records the changes it needs in existing files as requests in `ia-archive/v20-plan/items/v23-*.md`.

## Integration status

The Wave 1 notes below describe the initial implementation snapshot. The
December 21 integration gate recorded a passing compiled build and 217
passing artifact-boundary tests for that snapshot. The later source sweep
recorded 6,212 passes and six failures. See the local
`ia-archive/run/logs/v23-gate-status.md` for the tested scope and failures.
The acceptance checklist still requires evidence for each item before it
can be checked.

The current integration registers `harden_invention` and `repair_invention`
with their CLI counterparts, and `invention-reviewer` as a CLI helper.
Review and panel configuration remain optional. Live acceptance for review,
hardening, repair and completeness remains open.

## Wave 1

- [ ] Everything is optional (P1). Written, not run: the new blocks (`reviewerConfigSchema`, `planPanelSchema`, `plannedPanelSchema`, `hardenResultSchema`) are requested as optional fields of the config, the requests and the results, and `panelSettings` gives no panel for a missing block or a `size` of 1. Not written: `panelPlanner` returns `planNode` itself without a panel, `leafReviews` gives no gate without a `reviewer` block, and `completenessReport` starts no run without one
- [ ] Read-only agents give checked answers (P2). Written, not run: `src/application/invention/InventionAgentRun.ts` (`runAgent`, `reviewerCommand`, `reviewerBlock`), `src/invention/InventionAgentBriefFile.ts` (the name rule, atomic writes, an answer and a cost taken once), `src/invention/InventionReviewerPreset.ts` (`presetReviewerCommand`), and in `src/domain/invention/` the answer modules `inventionAnswerJson.ts` (`jsonInAnswer`, `answerJsonSchema`, `parseAnswerJson`), `inventionReview.ts` and `inventionCompletenessAnswer.ts`, each with its test file. Not written: `src/cli/inventionReviewerCommand.ts` (`rea invention-reviewer`) with `tests/boundary/cli/inventionReviewerCommand.test.ts`
- [ ] A review panel per leaf (P3). Written, not run, in `src/domain/invention/`: `inventionReviewConfig.ts` (`reviewerConfigSchema`, `reviewsLeaf`) and `inventionReviewBrief.ts` (`reviewBrief`, `refuteBrief`, one task text per lens), with tests. Not written: `src/application/invention/InventionReviewPanel.ts` (`reviewLeaf`: one run per lens, at most `concurrency` at once, then the refutation)
- [ ] A blocker sends the leaf back only when it is upheld (P4). Written, not run: `applyRefutation`, `blockedMessage` and `reviewLimitations` in `src/domain/invention/inventionReview.ts`. Not written: `src/domain/invention/inventionLeafReview.ts` (the `review` entry and its record) and `src/application/invention/InventionReviewGate.ts` (`leafReviews`, `withLeafReview`: the gate the build submission calls between verification and commit)
- [ ] A planner panel with a judge near the root (P5). Written, not run, in `src/domain/invention/`: `inventionPlanPanel.ts` (`planPanelSchema`, `panelSettings`, `panelApplies`, `plannedPanelSchema`) and `inventionPlanCandidate.ts` (the five angles, `candidateRefusal`, `candidateSummary`, `judgeSection`), with tests. Not written: `src/application/invention/InventionPlanPanel.ts` (`panelPlanner`)
- [ ] A hardening loop (P6). Written, not run, in `src/domain/invention/`: `inventionHardenRequests.ts` (`hardenInventionInputSchema`, `surveyRequestOf`) and `inventionHardenRounds.ts` (`weakLeaves`, `surveyVerdict`, `weakAtEnd`, `hardenLimitations` and the result schemas), with tests (those of `weakLeaves` and `weakAtEnd` in `inventionHardenRoundsWeakLeaves.test.ts`). Not written: `src/application/invention/InventionHardenWorkflow.ts` (`hardenInWorkspace`) and `src/contracts/invention/inventionHardenToolText.ts`
- [ ] Strengthening changes tests only (P7). Written, not run: `src/domain/invention/inventionHardenBrief.ts` (`hardenBrief`, the tests-only rules a builder reads, and `strengthenBriefNodeId`), with tests. Not written: `src/invention/InventionFileSnapshot.ts` (`snapshotInventionFiles`, with restore and changed) and `src/application/invention/InventionHardenLeaf.ts` (`strengthenLeaf`)
- [ ] A completeness critic (P8). Written, not run: the answer schema in `src/domain/invention/inventionCompletenessAnswer.ts`. Not written: `src/domain/invention/inventionCompleteness.ts` (`requirementSentences`, `completenessBrief`, `uncoveredRequirements`) and `src/application/invention/InventionCompletenessCritic.ts` (`completenessReport`). Two parts of P8 are in no item of the wave plan and are requests 5 and 6 of `ia-archive/v20-plan/items/v23-spec-docs.md`: the map written to `.ia/briefs/critic-map.md`, and the limitation line for the sentences after the first 40
- [ ] The extra runs are counted and held back (P9). Written, not run: `runAgent` starts every agent through `probe.runTest`, the port the v19 process gate wraps. Not written: `leafSpends`, `leafCost`, `reviewerKind` and `withCriticSpend` in `src/domain/invention/inventionLeafReview.ts`, and the `reviewer` kind of `spend_by_kind`

## Wave 2

- [ ] Wiring. The integration wave applies the requests of the item notes: the agent store and probe ports and their composition; the `reviewer` block and `planner.panel` in the config file, the configure request and the results; the review gate in the build submission and in dispatch; the panel in the plan workflow; the critic in `finishInvent` and in verify; reviewer spend in the tallies; the `harden` and `completeness` result fields; the tool `harden_invention` with its CLI twin, its effects and the name lists, and its refusal under the memory floor, wrapped as the survey is (request 7 of `v23-spec-docs.md`); the CLI command `invention-reviewer`. `inventionResults.ts` and `inventionToolContracts.ts` are split first: when the wave was planned they had 239 and 235 of the 240 non-blank lines a file may have
- [ ] Surfaces and docs: the tool texts (configure, plan, dispatch, verify and the new harden text), a hardening step in the `invent_anything` prompt, the main guide, the three skill-reference copies, the guarded name lists (`harden_invention` among the tool names, `invention-reviewer` among the CLI-only commands) and the count words of the invention tools
- [ ] Boundary tests through the built CLI with a fake claude: a review that blocks once and then passes; a blocker on the last attempt, recorded and reported as unresolved; reviewer spend in `spend_by_kind.reviewer`, and a run that stops at `max_usd` because of it; a root panel with a judge; a harden run that restores a changed source file and records only passing tests; a harden run whose builder changes a file of another node, named in the limitations; `harden-invention` refused with the floor message when `REA_IA_MIN_FREE_MB` is above the machine's memory; the critic at the end of `rea invent` and in `verify-invention` with `completeness: true`, with the map in `.ia/briefs/critic-map.md`; a workspace that configures none of it. The CLI test of `invention-reviewer` runs in process

## Acceptance

- [ ] Every gate, test and run below went through the capped scripts in `ia-archive/run`
- [ ] A real run with the review panel on (the v18 `clib` goal, the default lenses plus `facts`): review rounds, rounds that sent a leaf back, the findings of the last round, the upheld blockers read from the attempt notes, real defects among the upheld blockers, reviewer dollars per leaf
- [ ] A real run with a panel of size 3 at the root (the v18 stack VM goal with the configuration of the v19 run and only the panel added), set beside the v19 run
- [ ] The completeness critic on a copy of the archived v18 `clib` workspace, each verdict checked by hand against the map in `.ia/briefs/critic-map.md`
- [ ] A workspace that configures none of it: the archive loads with the v23 build, and a run writes no agent brief
- [ ] Self-adoption, with IA's own time reported apart from the test run
- [ ] `harden_invention` on IA's own tree, after self-adoption and with a `builder` configured in the repository's `.ia/config.json`, set beside the hand-driven v18 loop; the checksums of the repository's files before and after differ in test files alone
- [ ] Reverify of the v23 leaves with `changed_since` (the hardening run above is the survey)
- [ ] Repo gates
- [ ] Commit and push to `main` on the private remote
