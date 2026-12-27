# Can per-tool LoRA save frontier tokens?

Decision record · 27 December 2026 · Deferred research · Historical offline experiments

**Start with the evidence the supervisor needs.** Use a deterministic operation when it can compute the answer and prove coverage. Spend local generation on choosing a useful operation or resolving ambiguity. Compare against that same operation with no model. Only that comparison isolates the value of learning.

The former offline research bench (`specialists/research/`) ran separately from the [proposed learning design](learning.md). Its scope was replay and measurement. Repeating the experiments requires restoring the offline harness.

## What the measurements support

| Intervention                                            | Direct | Assisted |  Difference | Correctness                                                      |
| ------------------------------------------------------- | -----: | -------: | ----------: | ---------------------------------------------------------------- |
| Monitor a running command, four groups of seven         | 71,389 |   71,519 |    130 more | Both matched 26/28 historical choices, missing both useful waits |
| Rank 498 project lint warnings and show five candidates | 19,739 |   17,789 | 1,950 fewer | Both returned the exact top five in order                        |
| Specific mix of five calls per arm                      | 91,128 |   89,308 | 1,820 fewer | Three of five batches fully correct in each arm                  |

These are GPT-6.2 Sol Medium usage records including cached input. Uncached input rose from 40,292 to 46,864 in the mix. The gross 2.00% reduction does not imply lower cost. The one 9.88% ranking result used a frozen model to choose an operation and deterministic sorting to reduce evidence. A script can do that sorting. No learned savings are established. Original calls were separate CLI conversations. Repeat with persistent sessions before forecasting deployment.

A local pilot used 80 training cases from two Codex sessions' combined 108 process observations. One session supplied 107 observations. Sixteen of the final 28 inputs repeated training feature values. Only elapsed time, observation count, output length and running state were visible. The observed next action is an imitation label, not a proof of necessity. These 80 examples in eight batches have zero production credit.

### Weight-space experiment on the RTX 4050

The real 2B adapter covered 132 targets. Aggregate effective update norm was 1.33823. Per-target truncation to rank 4 gave relative Frobenius error 67.51%, rank 8 gave 48.80%, rank 16 gave zero. Those are reconstruction errors, not task accuracy. Keep rank 16 for the experiment.

The offline replay scaled B while retaining A and all frozen parameters. The same 28 cases ran at each setting with greedy decoding and no effects. Times exclude loading and are ordered, single-run diagnostics.

| Update multiplier | Exact decisions | Useful waits recovered | Wrong actions on 26 handoffs | Seconds |
| ----------------- | --------------: | ---------------------: | ---------------------------: | ------: |
| 0                 |               2 |                    2/2 |                           26 |  15.007 |
| 0.5               |              26 |                    0/2 |                            0 |  14.006 |
| 1                 |              26 |                    0/2 |                            0 |  13.363 |

No invalid responses occurred. Half strength and full strength both collapsed to handing off. **Leave monitoring with the host.** First improve the task signal with authorized fields such as dependency readiness, number of runnable alternatives and remaining deadline. Without enough useful cases to distinguish alternatives, more training on the majority action will obscure the problem.

## Architecture decisions

1. **One shared frozen base.** Pin Qwen3.5-2B revision `15852e8c16360a2fea060d615a32b45270f8a8fc`, BF16, one FP32 rank-16 adapter with alpha 32 per tool. Use resident CUDA on this 6 GiB machine. Serialize GPU work. Record cold and warm latency separately. The short qualification peak was 4,530 MiB allocated. Long contexts and concurrent workloads remain unqualified. Measure host streaming separately when necessary.
2. **Hard routing by authorized tool.** The host selects the registered tool and binds its revision, workspace, scope, base lock and release. The mixture is a library of specialists with one active slot per assignment. A router cannot expand permissions. In research, family selection compares direct, deterministic and expert strategies within that binding. No cross-tool parameter transfer, token-level gating or multiple resident models. Unknown families use the direct path. The offline selector never changes the production threshold.
3. **Compact, verifiable results.** Bind the original artifact digest, operation, input scope, counts examined and omitted, output, limitations and evidence handles. For ranking, verify the cutoff and tie order on the full input. For failed tests, retain failure identifiers and source spans. Escalate on missing coverage, contradictory evidence, side effects or a request for raw detail. Include expansion and rereads in the bill.
4. **Learning stays supervised.** Frontier-approved observable actions teach each tool. Ten distinct authorized demonstrations trigger one batch. Use installed lineage for the configurable threshold, initially 100. DSPy projects examples, NOOA runs the worker and GEPA remains an occasional separately costed instruction experiment. Keep the same supervisor, two targeted follow-ups at most, then reconcile outstanding effects and resume on the frontier. Recovery counts only once under the original grant. No judge, reward model or held-out promotion gate.
5. **Study weights before modifying them.** Inspect the effective change ΔW = 2BA. Compare release norms, per-target singular spectra, cosine and cancellation. Never average raw A and B independently because equivalent factorizations can have different coordinates. If two authorized same-tool snapshots become available, try Δ = (1 − λ)Δold + λΔnew for λ in {0, .25, .5, .75, 1}. Use thin QR on concatenated factors and SVD on the small core. Recompress each target to 16 and record error. Compare against equal-budget continued training and both endpoints. The analyzer measures feasibility only. Writing a merged adapter or changing the base requires a separate implementation decision. No second compatible trained release was available for a real pair in this study.
6. **No base editing for this experiment.** A changed base invalidates the identity underlying all tool releases. Consider a separate frozen research fork only if multiple families show the same reproducible residual error after deterministic and per-tool controls. Require a new lock, fresh adapter lineage, rollback to the original worker and independent measurements on unaffected tools. Never overwrite the original.

## Experiment sequence and stop rules

| Step               | Work and owner                                                                                                                                              | Evidence that decides the next step                                                                                                                                                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Collect         | Host freezes tasks, permissions, model versions, prompts, budgets, expected outcomes and project groups before scoring.                                     | Deduplicate assignment, retry, source and related trajectories. Use disjoint projects and later sessions. Keep natural prevalence and a balanced minority diagnostic separate.                                                                                                                                             |
| 2. Reduce          | Tool author compares raw evidence with deterministic reduction alone on ranking, test failure localization and documentation checks.                        | Same requirements, same evidence access and same result checks. Stop local generation for tasks where deterministic output already suffices.                                                                                                                                                                               |
| 3. Learn           | Worker compares always-defer, fixed heuristic, zero adapter and per-tool snapshots after 10, 30, 60 and 100 unique assignments, with and without reduction. | Track useful-action recall, wrong actions, malformed results, handoffs, recovered effects, failure rate, latency and full frontier tokens. Subthreshold work stays in replay.                                                                                                                                              |
| 4. Route           | Analyst fits a family table on at least three independent calibration groups.                                                                               | Only candidates correct and cheaper in every calibration group qualify for this offline table. Freeze before test. Unsupported candidates revert to direct. Do not infer readiness from training loss.                                                                                                                     |
| 5. Compare weights | Analyst runs the spectrum and interpolation controls above only on permission-compatible releases.                                                          | Stop if the best endpoint or continued training matches the candidate. Reject regressions on rare cases or earlier capabilities. Report unknowns if coverage is missing.                                                                                                                                                   |
| 6. Confirm         | Host runs paired trials on at least ten independent test projects per family. Alternate order and report cache, cold start, timeouts and failed attempts.   | Research target is at least 10% fewer gross frontier tokens versus the cheapest equally correct control, lower bound of paired group savings above zero, no lost accepted tasks, no unauthorized effects and no worse useful-action recall. Otherwise report inconclusive or negative. This is a reporting criterion only. |

Challenge stale grants, changed locks, incompatible adapters, invalid outputs, timeout, OOM, busy training, cancellation, interrupted receipts and restart. Confirm status before retrying an uncertain effect. Verify one execution, preserved previous release and no duplicate credit. Record time through the 25-second foreground deadline including scheduling. Publish per-family results, failure counts and tokens per correct completion with every failed attempt charged. Report local tokens, wall and CPU time, process-family peak memory, GPU peak and cold/warm split. Missing telemetry stays unknown.

## Evidence and prior work

IA architecture-first ledger `lora-research`, revision 11 at design readiness, split accounting and routing from geometry. Local bundle `.cache/lora-research/references.json` contains REA observations from installed PEFT 0.22.0 bytecode, compiled IA JavaScript and the checkpoint header. The ledger and bundle stay local. REA summary evidence IDs follow.

- `ev_c51ee4af8596b39de4329a4d5b983f6b0741b24d5169ad4b8b05a82857d2b84a` covers merge utilities.
- `ev_5586d34577ba78cfc14377019af705e3b7faf857766ab9219852acdb84d025c1` covers LoRA model code. Source inspection of PEFT's SVD path showed scaling via get_delta_weight before weighted combination. The bench computes equivalent low-rank statistics without allocating a full update matrix.
- `ev_aeb2bf04095715c27a0f5c4af8e07c6697d63b79ec52cc978aa92ae7705db69b` covers the runtime, policy and worker pool. The former assignment service (`src/application/invention/SpecialistService.ts`) and runtime (`src/invention/specialists/Runtime.ts`) established eligibility and scheduling boundaries.
- `ev_7ea2b9d37b06f09788761475b2312f872dc9f14e9384cf8fbf3809ccd679b4c2` covers header declarations only. The worker independently checked the checkpoint lock before replay.

[Modular LoRA libraries](https://arxiv.org/abs/2405.11157) motivate the routing comparator. [LoRAHub](https://arxiv.org/abs/2307.13269) motivates testing combinations against their endpoints. [TIES-Merging](https://arxiv.org/abs/2306.01708) motivates interference checks. None establishes savings for IA.

Ultracode design review `wf_7aef0b87-bd2` used four GPT-6.3 Astra Medium agents with 400K compaction. Its source review lacked an independent coverage pass. Its 596,334 input tokens including 491,170 cached and 5,287 output tokens are research overhead, excluded from the earlier pilot. At 1,950 tokens saved per identical ranking task, that review alone would require 309 repetitions to recover in gross tokens. This is a sensitivity calculation, not a forecast.

## Custom network decision

The offline CPU probe used structured timing signals. A 3 → 8 → 1 tanh network has 41 learned parameters. The logistic comparator has four. Both operate on the same pre-action fields and use the same weighted loss. The proposed design assigns open-ended reasoning and generation to the supervisor and shared model. Training a new language model on these few choices would not supply missing information about what other work is ready.

| Probe                               | Matched / 28 | Useful waits / 2 | Wrong waits / 26 |
| ----------------------------------- | -----------: | ---------------: | ---------------: |
| Always hand off                     |           26 |                0 |                0 |
| Always wait                         |            2 |                2 |               26 |
| Elapsed time at least one second    |           27 |                2 |                1 |
| Logistic regression, all five seeds |           24 |                1 |                3 |
| Neural network, seeds 42, 43, 45    |           26 |                1 |                1 |
| Neural network, seeds 44, 46        |           27 |                2 |                1 |

The model never beat the rule. These are offline action matches. They do not measure a reduction in frontier calls. The one-second cutoff was inspected on these cases during exploration, so this comparison is not independent confirmation. Reusing the same 28 rows across methods and seeds does not create additional observations. Both test positives together accounted for just 97 historical frontier output tokens on their respective turns. Waiting incorrectly may cost far more through delay or recovery. Do not count either call's entire history as removable context.

The separate IA design ledger `routing-probe` reached architecture readiness at revision 3. REA inspected bytecode compiled from the installed PyTorch 2.16.0 linear layer and Adam optimizer. Observations `ev_7a06db96c8e08be045c0f8ced13756a3cc430464ded58e11a3809ab5fc0e5550` and `ev_fadeb179ffdc1623b65c1005d0b0bb88eefd757c64b615fd8d84f163387ddbb3` are in local bundle `.cache/lora-research/router/router.json`. Source inspection established the affine transform and optimizer bias correction. The choice of features, class weighting, architecture, seeds and comparison rules are IA experiment decisions.

### Follow-up design review and verification

Ultracode run `wf_d1019893-5ac` used four GPT-6.3 Astra Medium agents with 400K compaction. It took 127 seconds and reported 470,252 input tokens including 381,520 cached, plus 2,954 output. This second design run brings both reviews to 1,074,827 gross tokens, equivalent to 552 repetitions of the single ranking result if that saving persisted. This excludes implementation conversations, so it is not the full cost of the project.

**Decision for the next trial.** Keep the neural network offline. Freeze the heuristic before collecting fresh data. Hold out entire projects and later sessions, declare the decision timestamp, measure only evidence already visible and attach training membership and artifact hashes to a private manifest. Compare variants on separate calibration groups at the same wrong-wait budget. Compare precision and recall at natural frequencies as well as a separate minority diagnostic. Count saved frontier calls only on verified completion. Reject a complex router when the rule or linear control ties it. Do not combine classifier parameters with LoRA factors.

The existing split is process-only historical imitation. The network training and scoring run reproduced all seed outcomes after masking constant features. One fresh CPU process for the ten fits and controls used 4.20 seconds wall time, 5.77 seconds user time, 0.35 seconds system time and 917,616 KiB peak RSS including the PyTorch environment. This is not single-decision inference latency. The second CUDA replay also reproduced the three decision counts. Timings in the earlier table describe the first run only.

Both workflow reviews reported no independent coverage pass. Separate code reviews identified unmeasured supervision, cache accounting, grouping, action labeling, provenance and constant-feature issues. The final local run passed 17 Python research tests, Ruff and 27 standalone Rust oracle cases. IA Tool Creator verified and published the local `specialist_break_even` child at revision 4 with 25 publication cases. The artifact was 355,544 bytes and the slowest case took 398 ms within a 1,000 ms budget. Two MCP sessions exercised discovery and invocation. The analysis used local scripts and private inputs. The recorded findings retain the measurements and provenance.

If research resumes, the next milestone is a matched, project-disjoint live comparison with the cheapest correct baseline. That evidence, a second independent same-tool adapter and production-scale latency remain outstanding. No new paid benchmark was run for this plan.
