# IA v11: cheaper builders, honest budgets, trustworthy surveys

v10 made `rea invent` plan in parallel, track spend, scaffold empty workspaces and clean up failed attempts. Its real runs showed what to fix next:

- Builder runs are the cost. In the `wc` run, each builder attempt cost $0.70 to $1.70 and read 3 to 6 million input tokens (mostly cache), while each planner run cost about $0.45. Every leaf uses the same model, however small it is.
- The budget is checked only before a run starts, so the last run can overshoot: $5.32 against a $5 budget.
- The mutation survey looked like it miscounted: two of three "surviving" mutants of `inventionInventCommand` failed its tests when applied by hand. (In v11 this turned out to be a misdiagnosis: the hand-applied mutants were the other mutation site on the same lines. Confirming survivors is still worth having as a safety net against flaky or misrun checks.)
- Failed-attempt cleanup is off whenever builders run in parallel, because sibling builders' new files mix in one listing.

## Requirements

### Cost

- C1. **Model routing by leaf size.** `builder.small_model` and `builder.small_loc` (default 40): a leaf whose `estimated_loc` is at most `small_loc` is built with `small_model`. A leaf whose attempt with the small model fails is retried with the normal model. The dispatched entry names the model each attempt used. Without `small_model`, nothing changes.
- C2. **Predictive budget.** Before a planner or builder run starts under `max_usd`, IA estimates its cost as the mean cost of the earlier runs of the same kind in this call (planner or builder); before the first run of a kind there is no estimate, so it starts when the spend is under the budget. A run whose estimate would take the spend past the budget does not start. The limitation names the spend, the estimate and the budget.

### Trust

- T1. **Confirmed survivors.** The survey re-runs every surviving mutant once more, serially and in the main workspace (or in a sandbox that runs the exclusive runner alone), and reports a mutant as surviving only when the second run also passes. Survivors that the second run kills are listed as `unconfirmed` with the reason, so a flaky or misrun survey cannot report a strong leaf as weak.

### Cleanliness

- K1. **Cleanup with parallel builders.** With `builder.concurrency` above 1, each leaf's cleanup removes only new files under the directories of its own planned files that no node owns and that no leaf in flight planned. Files outside those directories are reported as `unattributed` and left alone.

## Acceptance

- A real `rea invent` run with `small_model: "haiku"` builds its small leaves with haiku, and spends less per small leaf than v10's sonnet-only run.
- With `max_usd` set below the cost of one more run, no run starts that the estimate says would cross the budget.
- The survey reports no survivor of `inventionInventCommand` that its tests kill when applied by hand.
- A two-builder dispatch whose leaf fails removes that leaf's new files and leaves its sibling's files in place.
- IA still adopts itself from nothing, no slower than v10 (98 s).
- The repo gates pass (the Grok verifier failure is accepted).
