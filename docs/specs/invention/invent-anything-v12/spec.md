# IA v12: exact survivors, remembered costs, leaves that fit the cheap model

v11's real runs and its survey left four things to fix:

- A survivor is recorded by file, line and operator only. When a line holds several sites for one operator (`.min(1).max(4000)`), nobody can tell which one survived; in v10 that ambiguity produced a wrong "the survey miscounted" diagnosis.
- The first run of each kind has no cost estimate, so a small budget can be overshot by one run ($1.07 spent against $0.90).
- Model routing rarely triggers: the planner sized the `wc` leaves above `small_loc`, so they ran on sonnet anyway.
- A planner may list a leaf's test file among its planned `files`. v11 stopped the red and mutation checks from stubbing it, but the file still counts toward the leaf's size and import audit as implementation.

## Requirements

- S1. **Exact survivors.** A mutant records its column and the original and replaced text as well as file, line and operator. The survey journal, the weak brief and `unconfirmed` carry them, and confirmation re-applies exactly that mutant. Old journal rows without them still parse.
- B1. **Remembered costs.** IA keeps the total cost and run count of each kind (planner, builder) in `.ia/costs.json`, updated at the end of every invent run. (Per-model builder costs are left for later.) Before the first run of a kind in a call, that mean is the estimate, so a budget that cannot afford one more run starts none.
- R1. **Leaves sized for the small model.** When `builder.small_model` is set, the planning brief tells the planner the small-leaf size (`small_loc`) and asks it to prefer splitting a leaf just above it into leaves at or below it.
- T1. **Planned tests are tests.** When a decision's planned `files` include test files, dispatch submits them as `test_files`, so the leaf's size, import audit and checks count only its sources.

## Acceptance

- A survey of a line with two sites names the exact surviving site, and hand-applying that site reproduces it.
- A second `rea invent` in a workspace with cost history stops before a run its remembered estimate cannot afford.
- A real run with `small_model: "haiku"` builds at least one leaf on haiku that passes.
- IA still adopts itself from nothing, no slower than v11 on the same machine.
- The repo gates pass (the Grok verifier failure is accepted).
