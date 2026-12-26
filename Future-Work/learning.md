# Learning from real work

**Deferred.** This describes a proposed process. No training or collection is enabled.

## One shared model, separate learning histories

Use supervised imitation of the frontier's observable actions. Keep Qwen3.5-4B frozen and update only the selected tool's adapter. Each tool has its own dataset, training queue, trained-example count, adapter versions and activation threshold.

During learning, the frontier performs the real task. Give the local shadow the same task and visible state before revealing the teacher action. Compare predictions with the recorded action if useful for diagnosing mistakes. Run any shadow execution against an isolated copy or replay recorded observations. If isolation is impossible, record a prediction only. The shadow never commits effects to the real project.

After activation, the main frontier session reviews each returned result. Its targeted follow-ups supply correction context. When it takes over, its own operations become new training targets. A local-only success does not supply a fresh teacher demonstration. A follow-up alone does not establish the exact tool action the teacher would have taken.

## What one demonstration contains

| Record | Content |
| --- | --- |
| Identity | Tool and schema version, task ID, demonstration ID, model and adapter revisions, permitted use and project scope |
| Assignment | Objective, constraints, accessible inputs, requested outputs and initial state |
| Decision steps | State visible before each action, operation and typed arguments, observed result or error, and who acted |
| Corrections | Local attempts, frontier feedback, remaining requirements and takeover state |
| Reference | Frontier actions paired with their actual inputs, final changes, deliverable references and completion evidence |

For a takeover, train the recovery from the partial state the frontier saw. Training that action against an empty workspace would teach the wrong behavior. Keep student mistakes as context only. Exclude hidden reasoning, credentials, unrelated files and data without permission for training. Keep private project records local and separate. Sharing a base model gives no permission to pool data or publish learned adapters.

## Batch lifecycle

1. Count a completed, eligible teacher demonstration once per tool and assignment. A multi-step task may yield many action pairs. Deduplicate retries and resumed sessions.
2. At 10 new eligible demonstrations, queue a batch for that tool. This is the proposed starting cadence. Snapshot the IDs so demonstrations arriving during the run remain pending.
3. Use DSPy to represent the task and actions as typed examples. Reuse recorded teacher outputs. Mix in selected older demonstrations to retain operations encountered less often.
4. Train a candidate LoRA through a compatible backend. Keep the working adapter available during training. Record the parent revision, dataset IDs, training settings and resulting artifact.
5. On successful training and load compatibility checks, atomically install the release for future tasks. Count only unique demonstrations incorporated into its training lineage. A failed or interrupted run leaves the previous release and pending examples intact.
6. Switch to local-first execution when the installed adapter reaches the chosen trained-example threshold. There is no separate model judge or unseen-task promotion gate. Continue collecting frontier recoveries and applying the same cadence.

**Example only.** With an activation threshold of 100 and batches of 10, nine successful batches cover 90 unique demonstrations. Collecting the next ten is insufficient until training succeeds and the updated adapter is installed. Replaying the first 90 does not increase the count. The value 100 remains undecided.

## Framework responsibilities

- **DSPy** is the proposed learning layer. Define signatures for observable state to next action and assignment to result. Store the tool trace as ordered examples. [BootstrapFinetune](https://github.com/stanfordnlp/dspy/blob/main/dspy/teleprompt/bootstrap_finetune.py) normally runs a teacher program to collect traces and delegates fine-tuning to a provider. Design a replay integration or pass prepared examples to the backend so paid frontier work is not repeated.
- **LoRA training backend** updates adapter weights and exports a compatible artifact. Confirm adapter-only training, continuation, loading and switching against the pinned Qwen3.5-4B revision.
- **GEPA**, when useful, proposes instruction changes for recurring mismatches. Supply concrete feedback from frontier corrections or structured action differences. A deterministic comparison can supply a score without a separate LLM judge. Reflection may still consume model tokens. Version instructions alongside weights. See [DSPy GEPA](https://github.com/stanfordnlp/dspy/blob/main/dspy/teleprompt/gepa/gepa.py).
- **NVIDIA NOOA**, when useful, represents a stateful tool agent through typed methods, context and execution history. Map its visible events to the same demonstration format. Keep the lightweight tool independently callable. See [NOOA](https://github.com/NVIDIA-NeMo/labs-OO-Agents).

These integrations are design proposals. They have not been validated together in IA.
