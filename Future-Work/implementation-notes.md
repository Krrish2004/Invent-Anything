# Decisions for later implementation

**Deferred until explicitly requested by the user.** These notes are outside the current delivery checklist. No action is scheduled.

## Final model selection

All tool specialists share the frozen [Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B) checkpoint. Each tool trains its own LoRA. The choice prioritizes visual inputs, repeated fine-tuning and adapter switching. IA has not yet benchmarked this setup.

## Decisions still open

- Pin the exact Qwen3.5-4B revision and tokenizer when implementation is authorized. Measure training and inference memory separately and verify adapter switching on the target hardware.
- Set the activation threshold and confirm how to count a demonstration. The proposed unit is one completed task with usable teacher actions. The batch trigger is 10. Neither 100 demonstrations nor a GEPA schedule was agreed.
- Choose the training backend, compute budget, historical replay mix, storage and retention rules, and when GEPA or NOOA adds enough value. Confirm the host can provide authorized, observable demonstrations and resume frontier control.
- Define how tool schema changes, a new base revision or a rollback affect compatibility and training counts. Default to frontier control when there is no compatible adapter.

## Why the design changed

The initial discussion explored one model per tool, size-based routing, RLVR, GRPO, DPO, reward functions, independent judges and held-out promotion tests. The selected design uses one shared base, one LoRA per tool and supervised frontier demonstrations. The teacher is assumed authoritative for imitation. Local predictions are never preferred merely because they were cheaper. Independent reinforcement learning and a separate model supervisor are outside the initial scope.

The main session still spends tokens reviewing work. A silent mistake can escape review, and a count of examples cannot guarantee mastery. Return concise evidence tied to the assignment, including existing tool checks and links to details. Keep IA's normal product verification. Track frontier tokens per completed assignment, follow-ups, takeovers, training cost and latency to learn whether delegation actually saves resources.

## Scenarios to verify after authorization

| Scenario | Expected behavior |
| --- | --- |
| Two tools share a base | Selecting one never loads the other's adapter or advances its counters. |
| Shadow proposes a write | Only the frontier can affect the real workspace during learning. |
| Nine demonstrations, then a tenth | Exactly one batch is queued. A duplicate event cannot trigger another. |
| Training fails at the activation boundary | Frontier remains in control. Retry preserves examples and counts them once. |
| Local completes immediately or after one correction | The main session accepts and stops prompting. |
| Task resumes after the first correction | Only one follow-up remains. If incomplete afterward, the frontier takes over automatically. |
| Frontier completes a partial task | Preserve prior effects and record recovery from the actual partial state. |
| Cancellation or missing permission | Stop or report the blocker. Switching models cannot expand authority. |
| Adapter becomes incompatible | Preserve work and route to frontier control until a compatible release is available. |

These scenarios check orchestration behavior. They do not introduce an imitation benchmark as a condition of activation.
