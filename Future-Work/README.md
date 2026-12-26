# Tool specialists for IA

**Deferred until the user explicitly asks to implement this feature.** This is a design record only. It does not authorize data collection, model downloads, training, execution, publication or changes to the current IA roadmap. Completing the current IA project does not activate this work.

The goal is to reduce frontier-model tokens spent operating tools while keeping the main Claude Code or Codex session responsible for the result. Each tool should eventually accept a task as a subagent, carry out its own operations and return the deliverable with concise evidence.

## Reading order

1. [Architecture and supervision](architecture.md) explains the shared base model, Tool Creator, activation threshold, two follow-ups and frontier takeover.
2. [Learning from real work](learning.md) describes the data, DSPy, GEPA, NOOA, training cadence and adapter lifecycle.
3. [Decisions for later implementation](implementation-notes.md) records open choices, alternatives, risks and scenarios to check when work is authorized.

## Decisions to preserve

| Question | Decision |
| --- | --- |
| How many models? | All tools share one frozen [Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B) base. Each tool ships its own LoRA specialized for exactly that tool. |
| Who teaches? | The main frontier session provides the reference approach. Treat that as a design assumption. |
| Who acts first? | Frontier until enough demonstrations have actually been used in successful fine-tuning. Local afterward. |
| When does learning happen? | In batches. Start with a trigger every 10 new eligible demonstrations per tool. Activation has a separate threshold. |
| Who decides whether work is complete? | The main frontier session compares the returned work with its request. No separate judge or held-out imitation test for activation. |
| What if work is incomplete? | Two targeted local follow-ups at most. If still incomplete, the main session automatically takes over the same task and teaches from the recovery. |

The existing [IA product contract](../docs/specs/invention/autonomous-delivery/spec.md) continues to govern product acceptance. A specialist completing its assignment does not establish that the entire project is complete.
