# IA: Invent Anything by reverse engineering

REA explains what a shipped thing is and how it works. IA turns that understanding into a build: given only a name, an agent gathers what the thing is and what it does, works out how by splitting the goal into two smaller parts again and again, and then builds it from the smallest parts upward. IA is the ledger that holds this tree and refuses steps that skip the method. The agent does the reasoning; IA does not call a model.

## Method

1. **Understand.** Every node records what it is and what it does, each claim with a cited source marked observed, derived or inferred. REA's own analysis tools supply observed sources when a shipped artifact exists.
2. **Decompose top-down.** An understood node is split into exactly two children plus the glue that joins them, or it stops as a leaf: an **atomic fact** (already true or already exists, cited), a **buildable** unit (one class or algorithm within 120 non-blank lines, with its interface and test plan), or **blocked** by a named constraint. IA requires the constraint to be named; judging whether it is genuine, rather than an unexamined "impossible", is the agent's job.
3. **Build bottom-up.** Building starts only when no node still needs knowledge or a decision. A buildable leaf is complete when its files hold at most 120 non-blank lines and its test command exits zero. A split node is complete when both children are complete and its own test passes over the glue. Completion is derived, never asserted.

## Requirements

- R1. A ledger lives at `.ia/invention.json` inside a caller-selected workspace, so CLI and MCP calls resume the same invention across sessions.
- R2. Node ids encode position: the root is `1`, children append `.1` and `.2`.
- R3. Knowledge is required before a decision; a decided node must be reopened before it is decided again; reopening discards its subtree.
- R4. A split has exactly two children with distinct titles that differ from the parent's.
- R5. A buildable leaf, or a split node's glue, may name earlier nodes it depends on; the node waits until they are complete, and its build is invalidated when theirs change.
- R6. IA measures files itself: non-blank lines and SHA-256. One implementation file belongs to one node.
- R7. IA runs the test command itself, without a shell, inside the workspace, under a timeout.
- R8. A build is current only while the upstream builds it was verified against are unchanged; otherwise the node is ready to build again.
- R9. Every reply carries the single next step and the nodes that can be built now, so parallel builders can take the whole frontier.
- R10. Refused steps name the rule that forbids them and leave the ledger unchanged.

## Non-goals

IA does not judge whether a decomposition is wise, generate code, sandbox the test command, or lock the ledger across processes.

## Acceptance

IA is built with its own method: its tree, leaf contracts and build order are in [plan.md](plan.md), each leaf is built by a separate builder, and the finished tool replays that tree into a ledger whose root reaches `complete`. Met on 2026-11-14: see the acceptance task and verification in [tasks.md](tasks.md).
