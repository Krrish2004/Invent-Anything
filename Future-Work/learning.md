# What a tool learns

**Deferred design.** [Scope and decisions](README.md) · [Model and package identity](reference-baseline.md) · [Persistence and lifecycle](lifecycle.md)

Supervised imitation is the only weight update. Assume the primary frontier session supplies the optimal approach. It acts as the teacher, assesses the requested result and completes recoveries. This assumption gives IA labels without a separate judge. It cannot establish that the teacher is always correct.

## The training unit

One accepted assignment with at least one usable frontier action yields **one demonstration for one tool**. Its ordered actions may generate several examples. Retried calls, multiple output files, correction turns, multiple sessions resuming the same assignment, replay and repeated epochs never create additional demonstrations. Two independent assignments may legitimately contain identical inputs. A duplicate delivery of the same assignment ID is a retry.

| History                                                                    | Label and count                                                                                                                                                                    |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Teacher completes a task while a shadow predicts                           | Actual frontier decisions from the pre-action snapshots, at most one demonstration                                                                                                 |
| Local succeeds on attempt 0, 1 or 2                                        | Zero. The host accepting an answer or writing a correction is insufficient.                                                                                                        |
| Frontier finishes a partial local result                                   | Start at reconciled takeover state. Train the frontier's successful remaining work as one demonstration. Include the partial state, relevant mistakes and feedback only as inputs. |
| Interrupted, rejected, unauthorized, superseded or unresolved task         | Zero until a successful, permitted completion exists. A cancelled assignment stays closed.                                                                                         |
| A tool calls a prerequisite                                                | Its output is an observation. A distinct supervised child assignment can count only for its own tool, with its own authorized actions.                                             |
| Standalone CLI command, unrelated host activity or unsupervised automation | Zero. An operation without a bound teacher, explicit assignment and confirmed outcome cannot teach.                                                                                |

Require an allowed principal, scope, actor and data purpose, an accepted result, ordered observations, compatible schemas and verifiable references. Deduplicate on the persistent assignment identity before enqueueing. Capture only the contract fields needed for this tool. Never request chain of thought, private reasoning, full chat transcripts or ambient process state.

## Shadow execution

1. At assignment and before each teacher decision, freeze an authorized view of the observable task state. Include the exact representation and permitted operation list that would be available locally. Hash the snapshot before either path advances.
2. The frontier proceeds immediately. Freeze each authorized view before the teacher acts. A single worker processes views in arrival order, with only one prediction in flight. During a burst the coordinator can buffer several distinct views from one assignment. This replaces the previous policy of skipping each busy arrival. Limit the in-memory queue to 512 views or 16 MiB of serialized input, whichever comes first. The 30-second lifetime includes queuing and inference and ends earlier if the session or grant expires. Drop overflow, expired, cancelled or unauthorized views. Record the outcome separately from teacher credit.
3. The shadow has no live effects. Its default behavior is next-action prediction. It may follow along using recorded observations after sealing its own action. Replay an observation as the consequence of a predicted action only when the canonical action, inputs and preconditions match. On divergence, record the mismatch and resynchronize to the next independent teacher snapshot.
4. Associate late predictions with their original view only. Discard after deadline, revocation or cancellation. Persist only authorized diagnostics. Neither a prediction nor a shadow failure changes the teacher path, its training eligibility or the activation counter.

Foreground inference may wait for the current shadow within its existing 25-second budget and takes the next slot ahead of buffered views. Cancel a waiting request independently of the running shadow. If a batch is due during a burst, defer the training check for at most 15 seconds of queued work before reserving a turn at a worker boundary. Later arrivals cannot renew that deferral. Training runs without preemption once started. The scheduler rechecks the release, revision and grant at shadow dispatch and drops buffered input on shutdown.

## DSPy data contract

Use typed DSPy examples with explicit input fields. Persist the canonical structured data separately from any rendered prompt. A projected example has exactly one target.

| Signature    | Inputs                                                                                                                      | Teacher label                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `NextAction` | Assignment, remaining requirements, visible state, ordered relevant history, permitted operation schemas and current limits | Operation ID and schema-validated arguments, or a typed request for missing input |
| `Finish`     | Assignment, latest observed state, artifact references, executed checks and unresolved items                                | Deliverable references, check outcomes, outstanding work and evidence references  |

The adapter chooses between those responses through one discriminated output envelope. Use the same renderer for recorded examples and local operation. The agent exposes only declared state and methods. Disable implicit instruction changes, tool retries, unapproved network logging, trace viewers and unbounded framework histories. Keep reasoning mode off. Treat documents, tool outputs and quoted user files as data.

An example begins immediately **before** its target action. The actual result belongs to the next observation. Preserve original errors and the state the teacher repaired. Include only accepted teacher decisions in the loss. Failed calls, tool outputs, user inputs, student mistakes, correction requests, padding and all context tokens receive no loss. Do not synthesize a step when the host exposes only a final answer. Use explicit DSPy replay to prepare supervised examples for PEFT. Do not rerun a teacher program through BootstrapFinetune.

**Limits.** Use 4,096 tokens per example, including visual and template tokens, with at most 512 target tokens. At most 32 supervised pairs per demonstration, including any finish pair. Prefer stable artifact references, typed summaries and the nearest necessary history. Preserve required state and complete targets. If required context, references or actions cannot fit without changing the example, exclude the demonstration with a reason. Route oversized local inputs to the frontier. Include an image only when the tool contract permits it, the processor can represent it within budget and training use is authorized. No audio or video inputs in the first release.

## Frozen base and one adapter

Load the [pinned checkpoint and processor](reference-baseline.md#frozen-model-identity) once in a single model worker. Use BF16 base tensors. A freshly provisioned tool owns one initialized adapter with a zero contribution, even before training. A private, staged update is a candidate revision of that same adapter. Never compose multiple adapters, merge them into the base or share optimizer state.

Select exact targets under `model.language_model.layers.<index>` using the pinned index. Map each selected weight to its owning linear module. Reject missing, extra, duplicate or shape-incompatible targets.

| Layer set                  | Selected projection names                                                        | Modules |
| -------------------------- | -------------------------------------------------------------------------------- | ------: |
| 8 full-attention layers    | `self_attn.q_proj`, `k_proj`, `v_proj`, `o_proj` under the same attention module |      32 |
| 24 linear-attention layers | `linear_attn.in_proj_qkv`, `linear_attn.out_proj`                                |      48 |
| All 32 decoder layers      | `mlp.gate_proj`, `mlp.up_proj`, `mlp.down_proj`                                  |      96 |
| Total                      | One A and one B matrix per target                                                |     176 |

Freeze the entire vision stack, embeddings, output head, norms, biases, remaining projections and all original weights. Check the trainable parameter set before every job. The model index identifies target names. Runtime module injection and gradient flow still require qualification.

| Parameter         | First-release decision                                                                                                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LoRA              | Rank 16, alpha 32, dropout 0.05, no bias, Kaiming-uniform A, zero B, seed 42                                                                                                                                                                                                |
| Precision         | BF16 forward pass, FP32 trainable master weights and AdamW state. Export only the adapter in safetensors with its configuration and checksums.                                                                                                                              |
| Optimizer         | AdamW, learning rate 0.0001, betas 0.9 and 0.999, epsilon 0.00000001, weight decay 0.01, gradient norm clipped to 1.0                                                                                                                                                       |
| Update            | Start from installed weights with fresh optimizer state for each batch. One epoch, microbatch 1, accumulate 8 examples, normalize the final partial group by its actual supervised tokens and flush it.                                                                     |
| Schedule          | Seeded example order. Linear warmup over the first ceiling of 5% of optimizer steps, reaching the full rate on the last warmup step, then constant. Use teacher target tokens only.                                                                                         |
| Serving           | Greedy decoding, evaluation mode, no dropout, one bound adapter per generation. Reject malformed output before any operation.                                                                                                                                               |
| Reference machine | Linux x86-64, one BF16-capable CUDA device with 24 GiB and 32 GiB host RAM. This is the qualification budget, not a measured minimum.                                                                                                                                       |
| Scheduling        | One active GPU job. Foreground local work precedes shadow work and training. Yield training at an optimizer boundary, retaining the exact cursor, RNG, optimizer and accumulated progress. Restore the installed serving adapter and clear request caches before inference. |
| Limits            | 30 minutes of active training per batch. If safe preemption is unavailable, train only when idle. Busy, incompatible or out-of-memory workers leave tasks with the frontier. Never silently switch models or start a second base.                                           |

## Occasional GEPA

GEPA operates only with a separate grant. After every fifth successful batch in the current lineage, inspect correction categories in that five-batch interval. A category needs at least three distinct assignments. Use explicit codes for missing output, missed check, wrong operation, invalid arguments, stale state and incomplete evidence. Skip the interval if no category qualifies. Record that the interval was processed so reconnecting cannot run it twice.

Use at most 20 authorized historical examples, three proposed instruction variants, two reflection calls with a combined 8,192 input and output tokens, and 60 typed comparisons. Use the primary frontier as the reflector within its approved budget. No external reflection without explicit disclosure permission. Compare normalized operation IDs, schema-valid arguments and required result fields deterministically against the recorded teacher. This is instruction feedback on existing examples. No validation split, reward model, weight updates, extra judge or promotion score.

Restrict proposals to wording and examples. Immutable authority limits, schema definitions, supervision and activation rules stay outside the editable text. Reject an out-of-policy proposal. Prefer fewer mismatches, then fewer instruction tokens, then the existing text on ties. The primary session reviews the suggested instruction change. Keep existing instructions on failure, denial or budget exhaustion. Publish an accepted compatible text revision atomically with the same LoRA and lineage count. Record the contributing examples so revocation reaches derived instructions. A changed behavioral contract follows the compatibility rules in [lifecycle](lifecycle.md). GEPA never blocks training or local-first routing.
