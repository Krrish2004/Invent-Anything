# IA evidence selection model

27 December 2026 · Deferred research architecture · Historical offline experiments

**Research proposal.** Evaluate a small model for choosing evidence to show the supervisor. Keep reasoning, final acceptance and recovery with the originating frontier session. Use exact code wherever a rule settles the question. Do not spend tokens asking a language model to reproduce a sort. The goal is fewer total frontier tokens per correctly completed engineering task.

The [former polling study](mixture-research.md) gave the classifier no reliable information about dependencies. A better question for IA is which observations support each requirement, what may still be missing, and when the supervisor should read the full evidence. This architecture uses established [set processing](https://arxiv.org/abs/1703.06114) and [low-rank adaptation](https://arxiv.org/abs/2106.09685). Its IA-specific contribution is how it separates evidence proposals, independently checked coverage and cost.

## Ownership and data flow

1. **Host** binds the tool, release, workspace, permitted operations, artifact digest and grant epoch. It resolves references and reads the complete authorized snapshot. Reject mismatches and stale authority before model inference. An unknown tool, missing artifact or unsupported evidence type goes to the supervisor.
2. **Projector** joins each requirement to supporting or contradicting observations. Deduplicate equal references and reject conflicting provenance. Keep original spans, source identities, raw data and labels in separate host-owned stores. Never forward arbitrary assignment fields. No hidden reasoning, usernames, paths, IDs, future feedback or acceptance outcomes enter the features.
3. **WitnessNet** scores requirement–evidence pairs and predicts escalation and costs when those heads have valid training data. A witness is a source observation that can verify a requirement. Only the host selects a tool-specific adapter. A model guess cannot select a different authority.
4. **Selector** includes mandatory and conflicting facts first. It prioritizes incremental requirement coverage per byte. A learned score can break ties between equally efficient candidates. A second experimental policy proposes one candidate per requirement. Keep those policies separate in reports.
5. **Verifier** checks the proposed references against the complete authoritative snapshot, including facts the model omitted. Recheck scope, freshness, digest and validity before exposing the result. Missing required evidence, contradictions, broken references, excessive size or impossible verification force expansion or handoff. The included offline coverage checker assumes the supplied coverage relation has already been validated. It cannot establish semantic truth from raw code.
6. **Supervisor** receives the compact evidence plus requirement map, scope, exact coverage, exclusions, failures and retrievable source references. It can inspect the original, issue two further instructions at most, then reconcile pending effects and recover in the same session. Do not change automatic delegation thresholds, train on unapproved traces, discard original evidence or give this model tool execution authority.

## Neural architecture and training

The research module accepts float32 CPU tensors shaped `[batch, requirements, observations, 32]` with a Boolean validity mask. The bound is 4,096 pair slots per sample. Masked padding never contributes. Empty requirements must remain visible to the host verifier even when no pair can be scored. Exceeding the limit requires the original evidence path. Never truncate silently.

| Feature positions, zero based | Contract for the first two fixture families                                |
| ----------------------------- | -------------------------------------------------------------------------- |
| 0–1                           | Failure record and reference record indicators                             |
| 2–4                           | Requirement linkage, freshness and source availability                     |
| 5–7                           | Relative payload size, mandatory status and contradiction                  |
| 8–31                          | Reserved zeros until a versioned projector and matched training data exist |

The shared encoder applies two affine layers, 32 → 64 → 64 with ReLU. It has 6,272 parameters. A newly selected expert computes `h + B(Ah)` with rank four and 512 trainable weights. B starts at zero. Freeze the shared model before adapter updates. Keep other experts frozen. No two tools' optimizer states or data grants overlap. Learned factors belong to this network's feature space and cannot be copied into Qwen. The historical Qwen3.5-2B specialist used a separate frozen base and rank-16 adapters.

Pool masked means, maxima and counts within requirements and then across requirements. A permutation of rows permutes the relevance scores while global predictions remain unchanged. Preserve identity externally for exact lookup and stable tie breaking.

| Head           | Supervision                                                                                          | Decision                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Pair relevance | Masked binary cross-entropy on independently validated support, including alternative valid evidence | Propose records only                                                                             |
| Handoff        | Asymmetric binary loss with higher penalty for missing a required escalation                         | Calibrate on independent projects, enforce mandatory stops first                                 |
| Frontier usage | Median and 90th-percentile pinball losses against observed whole-task frontier token counts          | Compare with the least expensive equally correct control, including review, retries and recovery |

Missing labels have no loss. No observed labels means skip the update. The fixture trains relevance only. Handoff and usage outputs are uncalibrated and must not guide live decisions. A future host projector must bind version, evidence schema, model and adapter digests and training lineage. The prototype neither consumes live sessions nor changes IA releases.

## First test on project diagnostics

A separate, deliberately small control model tests hard routing and weight scaling before introducing the larger network. It encodes diagnostic kind and log-scaled magnitude into 16 dimensions, concatenates a set mean, then scores each row. The unconditioned shared model learns normalized magnitude. Each tool receives a rank-two residual on the 32 → 16 context layer, 96 parameters. Freeze the shared weights, train each residual for 120 pairwise ranking steps, and compare residual multipliers 0, 0.5 and 1. Zero has no tool signal. This comparison cannot isolate the value of LoRA versus supplying the rule explicitly.

The IA oxlint log SHA-256 was `e69d5e15211434483559f5dc85b154cdd6a41037a2d8db4f807217a0b785a875`. The parser found 498 complexity and 409 function-length warnings. File hashes assigned rows to separate train, calibration and test pools before seeded sampling. Each set contains six of each type. There were 42 training sets, 10 calibration sets and 15 test sets. Of 907 records, 804 were used and 103 omitted to keep complete balanced sets. This is one project and two queries per set. It is not a project-disjoint generalization result.

For each rule, seed and multiplier, choose the lowest observed third-versus-fourth margin that yields at least five exact calibration answers with zero mistakes among proposals above that cutoff. Otherwise abstain. Rank ties use lower source ID. Check every proposal, including those the margin would reject, against exact sorting of the six relevant records. The verifier does not establish that the parser extracted every possible warning format.

| Seed | Scale zero exact / 30 | Half exact / 30 | Full exact / 30 | Full offered | Full rejected by exact check | Full verified |
| ---- | --------------------: | --------------: | --------------: | -----------: | ---------------------------: | ------------: |
| 42   |                     2 |               7 |              18 |            0 |                            0 |             0 |
| 43   |                     2 |               6 |              15 |           12 |                            1 |            11 |
| 44   |                     2 |               2 |              15 |            7 |                            0 |             7 |

Exact sorting solves all 30 by construction. The same 30 queries are repeated across seeds. Confidence alone let an incorrect answer through. Keep exact ranking deterministic. The benchmark took 13.62 s wall, 7.04 s user CPU and 0.67 s system CPU with peak RSS 877,868 KiB including interpreter and PyTorch startup. No provider calls were measured in this benchmark.

The experimental Rust verifier (`specialists/tools/evidence_topk/`) reconstructed rankings from supplied scores. The cross-check re-derived candidate lists from the original log and checked 180 calibration and 270 test proposals in 18 runs against Rust. It reconstructed cutoffs from the recorded margins and verified the offered subset by seed, rule, multiplier and query. A tampered offer was rejected. This checks threshold arithmetic, not the authenticity of the model logits. Rust confirmed 18 of 19 offered lists. The 270 test checks include abstentions. Rust independently validates ranking, while both paths share the Python input parser. This is not independent validation of source completeness.

## General network integration fixture

The complete shared model has 15,240 parameters including pooling projections and heads. Each selected rank-four expert adds 512. The integration run used seed 42 and 48 shared synthetic training samples split equally between two families. Each specialized arm and its full-network fine-tuning control started from an independent copy of the same shared state. Both saw the same 48 additional family-specific examples for 60 full-batch Adam steps at 0.01. The shared-only arm received no extra training. The second task is an abstract reference check. The fixture does not parse real documentation or test output.

Each of 80 evaluation cases has three requirements, eight evidence records, two possible witnesses per requirement before perturbations, a mandatory record, a budget of eight synthetic units and occasional missing proof or contradiction. The network proposes the highest-scoring record per requirement at probability ≥0.5. A mandatory record is retained even when it exceeds the budget. The verifier rejects an invalid set locally and charges the full payload for fallback. The exact oracle enumerates all 256 subsets per case. This bound applies only to the tiny fixture.

| Selector                               | Failure fixture, valid / 40 | Reference fixture, valid / 40 | Total payload including fallback |
| -------------------------------------- | --------------------------: | ----------------------------: | -------------------------------: |
| Full input, no reduction               |                           — |                             — |                            1,333 |
| Shared network                         |                          26 |                            15 |                              933 |
| Per-tool rank-four residual            |                          10 |                            23 |                            1,045 |
| Matched extra training of full network |                          23 |                            20 |                              956 |
| Deterministic incremental coverage     |                          27 |                            26 |                              731 |
| Greedy with expert tie breaking        |                          27 |                            26 |                              730 |
| Minimum feasible subset                |                          27 |                            26 |                              730 |

**Keep the deterministic selector as the default research control.** The expert improved on the reference fixture and regressed on the failure fixture. In the latter it proposed 24 over-budget sets versus five from the shared model. Pairwise relevance alone does not optimize the joint cost of the selected set. With the same greedy selector, the maximum predicted relevance across requirements broke equal-utility ties. The expert and fully tuned tie breakers each saved one synthetic unit on failures versus plain greedy, while the shared tie breaker saved zero. All three retained the same 53 valid sets by count. Do not infer a deployment benefit from one unit. Greedy coverage is not generally optimal. It has access to verified support sets while the network must infer relevance, which makes the comparison a deployment choice when that mapping exists, not a claim about representation quality.

The 27 infeasible cases include overlapping missing-proof, contradiction and budget conditions. All must fall back. Costs are artificial additive units, not measured bytes, tokens or money. The fixture excludes framing, reinspection, feedback and teacher costs. No percentage derived from this table is a frontier saving.

## Decision and next experiment

- Use exact deterministic reduction wherever coverage can be computed. Keep the neural component offline. Do not replace Qwen, modify production routing or train a new language model.
- For an authorized real study, separate project, source lineage, retry groups, template and time before feature design. Include novel projects and unseen tool revisions. Freeze the evidence budget, order, prompts, labels and minimum correct control on calibration projects. Require independent source verification and coverage of mandatory evidence. Do not infer completeness from model confidence.
- Test raw, deterministic, linear, shared, per-tool and matched full tuning with identical acceptance checks. Add learned tie breaking only where there are genuinely ambiguous candidates. Distinguish an incorrect proposal caught locally from an incorrect result accepted by the supervisor.
- Record all frontier calls, including schema load, review, two possible corrections, retries, fallback, expansion and continuation. Use paired accounting on test rows alone and estimate a 95% percentile interval for mean saved tokens per group with 2,000 seeded group bootstrap draws. Require at least ten independent test projects per family, at least 10% lower gross tokens versus the cheapest equally correct baseline, a positive lower bound on grouped savings, no loss of accepted tasks or useful-action recall, and no authority expansion before recommending a product change. These criteria are for research reporting only.
- Measure handoff calibration, underestimation of upper-tail cost, cold and warm latency, CPU, memory, local tokens, GPU load and supervisor time. Include full context, late cancellations, revoked access, forged references, repeated evidence and stale versions. Reject a design that loses original evidence or silently skips a requirement.

## Provenance

IA project `evidence-model` reached architecture readiness at revision 7. Tool Creator verified the Rust child at revision 4 and published `ia_evidence_topk` in the local registry. The compiled artifact measured 374,224 bytes. All 11 publication cases passed within the 1,000 ms budget. The slowest took about 377 ms. Source SHA-256 was `e2048e500eef4ef8d381cae4639f5b80294a2b2dee186cb223a5a53aa5d8aa55`.

Local REA bundle `.cache/lora-research/evidence-model/evidence.json` contains the following reference observations. Raw evidence stays in the local research workspace.

- `ev_c528e4297ffdcb99a22716339d4a4d75d4a350c7f2dce83cbbc97e5cbee2a351` covers built IA assignment projection, contracts and host connector. The former source projector (`src/application/invention/specialists/AssignmentModelView.ts`) distinguished required checks from observed outstanding work. Open-ended fields make an allowlisted feature boundary necessary.
- `ev_a26fac7b0f369ac792c2e9bd045c1dc1c572e90301c26900e34692e3687dd035` covers PyTorch pooling bytecode. The custom masked reduction handles unequal counts and empty groups directly.
- `ev_64a4f6cfdabaa55ba28e1ab879c3505c59d41d238f49a7c86d0c4c131f3bab4c` covers PEFT LoRA layer bytecode. Source inspection found the scaled two-factor residual added to the base output. This prototype uses unit scaling and does not claim checkpoint compatibility.

Ultracode design run `wf_7ff986f2-086` used four GPT-6.3 Astra Medium agents with 400K compaction. It took 132 seconds and reported 347,541 input tokens including 254,563 cached plus 3,356 output. Its budget excluded an independent coverage pass. Follow-up code review identified the need for matched fine-tuning, exhaustive small-set controls, explicit calibration status and Rust reconciliation. The offline rerun included those checks. Design and implementation overhead is excluded from benchmark inference totals.

## Reproduction status

The former machine-readable export (`specialists/research/evidence-results.json`) recorded split sizes, diagnostic digest, thresholds, per-arm measurements, Rust source digest and synthetic controls. The measurements and limitations above summarize that work. Repeating the experiments requires restoring the offline harness. The original lint log and detailed proposal records remain local. The first timing above predates the addition of calibration margins to the export. The rerun reproduced the test counts.

The final research suite passed 30 Python tests, four standalone Rust test groups, Ruff checks and documentation checks. A fresh MCP client discovered and invoked the locally published tool. The larger model reached an offline prototype. Production projection, authorized real-world coverage labels and learned cost estimates remained open. No new live frontier comparison was made for this architecture.
