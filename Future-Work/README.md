# IA tool specialists

**Deferred design and research · 27 December 2026**

Reduce the frontier tokens needed to operate tools while keeping the main Codex or Claude Code session responsible for the outcome. The frontier teaches each tool through normal work. Once the tool has learned from enough completed assignments, the same session delegates to it directly, checks its result and takes over when needed.

IA removed the experimental specialist implementation. This directory retains the [architecture](architecture.md), [learning design](learning.md), [lifecycle](lifecycle.md), [reference baseline](reference-baseline.md) and [qualification plan](implementation-notes.md). Resuming implementation requires explicit authorization. Project data use and deployment require separate grants. The [core product contract](../docs/specs/invention/autonomous-delivery/spec.md) governs the current product.

See the [mixture-of-LoRA research decisions and measurements](mixture-research.md) for the offline experiments and token accounting.

See the [custom evidence model](evidence-model.md) for the neural architecture, deterministic controls and independent verification results.

## How one tool changes over time

| Point in its life                      | Who acts                                    | What happens next                                                                                                                                                     |
| -------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enrolled with a zero-contribution LoRA | Frontier                                    | A local shadow predicts from the same authorized state in parallel. Only the frontier affects the real task.                                                          |
| Ten new eligible demonstrations        | Frontier while below threshold              | Reserve exactly ten. Train and install a new revision. Replayed examples and retries earn no extra credit.                                                            |
| Ninety trained, ten more collected     | Frontier                                    | A failed tenth batch leaves the count at 90. A successful retry reaches 100.                                                                                          |
| At or above the configured threshold   | Local specialist under frontier supervision | The host reviews the returned evidence, accepts immediately when complete or sends up to two targeted corrections.                                                    |
| Incomplete after both corrections      | Same frontier session                       | Preserve completed effects and the partial task, finish it, then learn from the authorized recovery. The next independent assignment remains local-first if eligible. |

**Ten is fixed. One hundred is configurable.** The activation count belongs to the installed adapter’s distinct authorized training lineage. It measures exposure, not mastery. No LLM judge, reward model, reinforcement learning or held-out imitation evaluation gates routing. The frontier’s approach is assumed optimal for imitation. Product acceptance always belongs to the main session.

## Decision register

The first five decisions preserve user requirements. The remaining entries are selected engineering defaults for the first implementation. They supersede the earlier undecided proposals. Change these defaults through a documented revision that identifies affected data, compatibility, migration and tests.

| ID  | Decision                                                                                       | Rationale and controlling detail                                                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D01 | One shared frozen Qwen3.5-4B and exactly one LoRA per enrolled tool                            | Preserve tool-specific learning without a full model copy per tool. [Identity and packaging](lifecycle.md#one-specialist-per-tool)                                                                |
| D02 | Frontier teacher first with concurrent effect-free shadowing                                   | Keep real work moving and prevent duplicate effects. [Shadow protocol](learning.md#shadow-execution)                                                                                              |
| D03 | Supervised frontier imitation via DSPy, NOOA execution and occasional GEPA instruction changes | Reuse actual decisions. The teacher never needs to reenact a task. [Teaching contracts](learning.md#dspy-data-contract)                                                                           |
| D04 | Train every ten new eligible assignments and switch automatically by actual trained count      | Separate collection, optimization and installation. [Batch transactions](lifecycle.md#batches-release-installation-and-routing)                                                                   |
| D05 | Same-session review, zero to two corrections, then automatic takeover                          | A restart cannot buy more attempts. Recovery begins at the actual partial state. [State machine](architecture.md#assignment-state-machine)                                                        |
| D06 | Default threshold 100 per registration                                                         | Ten full updates before the first default delegation. This is a policy choice without an empirical quality claim. A positive integer override applies to new tasks.                               |
| D07 | Five control operations on one IA server, explicit host handshake                              | MCP alone cannot guarantee that a client resumes the original conversation. [Host integration](architecture.md#host-integration)                                                                  |
| D08 | Registration UUID, explicit alias mapping, one authorized learning scope                       | Prevent duplicate credit and cross-project leakage. External integrations stay behind their host. [Lifecycle](lifecycle.md)                                                                       |
| D09 | Immutable checkpoint, BF16 base, rank-16 PEFT adapters over 176 decoder projections            | Cover both attention layouts. Preserve the shared weights. [Reference pins](reference-baseline.md) and [recipe](learning.md#frozen-base-and-one-adapter)                                          |
| D10 | One epoch, ten new plus up to ten older authorized demonstrations                              | Bound update cost and revisit less common operations. [Training unit](learning.md#the-training-unit)                                                                                              |
| D11 | Consider GEPA every five successful batches after three distinct matching corrections          | Limit reflection spend. The original frontier reviews wording changes. [Limits](learning.md#occasional-gepa)                                                                                      |
| D12 | Private principal-level SQLite store and immutable files, with project references only         | Prevent workspace copies from duplicating heads or authority. [Storage](lifecycle.md#storage-and-authority)                                                                                       |
| D13 | Separate permissions, 90-day raw retention, continuing derivative rights and revocation        | Prevent ordinary replay expiry from silently invalidating all learning. Prevent revoked weights from continuing to serve. [Deletion and rollback](lifecycle.md#retention-withdrawal-and-rollback) |
| D14 | Epoch fencing, receipts and resource-level reconciliation                                      | A lease timeout cannot prove an external write failed. [Effects and restart](lifecycle.md#effects-and-restart)                                                                                    |
| D15 | Staged rollout with reversible control switches and operational checks                         | Keep the standalone tool path available. [Phase plan, twenty scenarios and cost measurement](implementation-notes.md)                                                                             |

## Planning evidence and limits

The two read-only Ultracode design runs used GPT-6.3 Astra with medium reasoning and a 400,000-token auto-compaction setting. The first established the design. The second resolved competing interpretations of registration, authority, retention and rollback. Both reported limits on independent follow-up coverage. The plans do not constitute runtime evidence.

| Run               | Agents |   Elapsed | Input tokens including cached | Cached input | Output tokens |
| ----------------- | -----: | --------: | ----------------------------: | -----------: | ------------: |
| `wf_97f44b02-ae4` |      5 | 273.830 s |                       808,671 |      631,959 |        10,783 |
| `wf_d81dbf01-cfc` |      4 | 183.933 s |                       362,708 |      231,932 |         5,183 |

The remaining uncertainties are empirical. Each client must demonstrate authenticated continuation. The framework pins must resolve and interoperate. The reference machine must fit the measured workload. Adapter isolation, crash recovery, revocation, deletion and actual token savings must be tested. If a qualification check fails, keep the affected route disabled and preserve the ordinary frontier path. See [required acceptance scenarios](implementation-notes.md#required-acceptance-scenarios).
