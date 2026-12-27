# Architecture and supervision

**Deferred design.** The following interfaces are proposed. The [current IA contract](../docs/specs/invention/autonomous-delivery/spec.md) continues to govern the actual product.

## Position in the delivery loop

1. The frontier session preserves the original goal, paper or SRS. It defines the architecture and acceptance checks before building.
2. It selects authorized reference software and uses REA MCP to study each mechanism. It records what was observed, what is inferred and how to implement and test it in the architecture. Split unresolved mechanisms into submodules and repeat. Ask the user for unavailable required material and keep independent work moving.
3. After design review, inventory required operations and compare existing tools. For each missing capability use Tool Creator, the same recursive research process, a lightweight implementation preferably in Rust, behavior checks and measured resource budgets. A checked executable is immediately usable by the frontier.
4. A specialist assignment addresses one bounded piece of that work. It never replaces global design judgment, the host’s choice of references, permission decisions or final acceptance. Resume the parent after tooling. Test the actual product against the original objective.

## Components

```mermaid
flowchart TB
  U[Goal, paper or SRS] --> H[Main Codex or Claude Code session]
  H <-->|Authorized research and exported evidence| R[REA MCP]
  H <-->|Assignment, review, recovery| I[IA MCP or CLI]
  I --> S[SpecialistService]
  S <-->|Claims, budgets, evidence IDs| P[Existing IA project services]
  S <-->|Epochs, receipts, releases| D[Private transactional store]
  S <-->|Typed proposals and observations| A[NOOA agent worker]
  A <-->|Pinned tool and release| M[One frozen Qwen3.5-4B worker]
  S --> B[IA operation validation and execution]
  B --> T[Admitted tool]
  T --> B
  B --> S
  D --> L[DSPy example preparation]
  L -->|Authorized batch| M
  M -->|Staged adapter revision| S
```

Keep a single IA MCP server and a separate REA MCP server. The proposed TypeScript `SpecialistService` owns the assignment state machine behind both IA adapters. The local agent and model workers use private, supervised, versioned JSON pipes. They are not additional public MCP servers. Frame requests by ID, protocol version, deadline, epoch and payload length. Refuse unknown message versions, unsolicited results or cross-assignment replies. Carry large data by scoped artifact reference with digest. Never deserialize arbitrary executable objects.

**NOOA** supplies a typed agent object per assignment, visible state, a bounded observation history and one next-decision method. Use a one-prediction strategy with a local model adapter. Keep tool execution, looping and retries in IA. Disable generated Python execution, public method discovery beyond the manifest, transparent network providers, automatic trace export and framework retries that could repeat an operation. A failed parse returns a typed failure. Reconstruct the agent from durable state, never by replaying live calls.

**Model worker** owns the only resident frozen base across tools and IA client processes for the same local principal. Use an exclusive owner lock and a private local endpoint for multiplexing supervised requests. Connect to the owner or fall back to the frontier. Never start a replacement until the old owner is confirmed stopped. Switch adapters serially under a binding lock. Clear KV cache, prompt state, tensors and pending outputs between assignments. Pin the tool, adapter, instructions and scopes in each response. Quarantine a mismatched response before use. See [the training recipe](learning.md#frozen-base-and-one-adapter).

## Host integration

The main session initiates every assignment. The future host connector must bind its authenticated principal and resumable conversation identity to scoped task handles. It must be able to submit **observable** teacher decisions, review local results, resume the same conversation and continue automatically after a handoff. Require a capability handshake at assignment and revalidate it on reconnect. An arbitrary string naming a session cannot authenticate it.

The host connector runs the outer loop. A request for review returns control to the same frontier conversation, never to a new model session chosen by IA. MCP notifications can convey progress. They do not make an idle client reason or guarantee it can resume. If the connector cannot meet these obligations, use ordinary frontier calls. Never silently substitute an independent frontier agent. An unsupported client can still use the tools.

## Proposed public contract

Implement the following on the existing IA service only after authorization. Use the same schemas for the corresponding hyphenated CLI names, with a JSON request file or stdin. Ordinary tool contracts stay unchanged. Do not treat these control operations as training targets.

| Operation           | Required input beyond the shared envelope                                                                                                                                                                            | Result                                                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `specialist_assign` | Stable assignment ID, parent objective and claim when applicable, workspace, tool key, required output and checks, constraints, input references, grant references, budgets, host capabilities                       | Resolved compatible release, route, remaining work and first requested action. Duplicate with same canonical intent returns current state. Conflicting reuse is rejected.           |
| `specialist_step`   | Current epoch, expected state version and one tagged event. Advance a local decision, supply an authorized teacher decision, attach a checked observation or reconcile a prior effect.                               | One operation at most, with receipt or specific next action. The service alone executes live tool effects. An already performed external observation is recorded without execution. |
| `specialist_review` | Expected version, exact returned result digest and a host verdict of accept, incomplete, blocked or cancel. Include outstanding requirement IDs for incomplete work and targeted feedback when a correction remains. | Terminal receipt, same-task correction, automatic takeover or concrete blocker                                                                                                      |
| `specialist_status` | Bound assignment reference and optional event cursor                                                                                                                                                                 | Read-only snapshot with route, revisions, current attempt, operation receipts, pending effects, artifacts, open checks and next action. No lease takeover or retry.                 |
| `specialist_cancel` | Bound assignment, cancellation reason and request ID                                                                                                                                                                 | Acknowledged cancellation and cleanup status. Repeated calls return the same cancellation intent.                                                                                   |

**Shared input.** Protocol version 1, request ID, assignment ID, authenticated host binding and absolute workspace. Bind commands that change state to the expected assignment version and ownership epoch, except initial creation and authenticated cancellation. Carry both ledger and record revisions where applicable. For a stale request return the current version and a resumption reference. A duplicate request ID with identical content returns its recorded result without another operation. Reusing that ID with different content is a conflict. An expired or invalid grant never authorizes a cached payload disclosure.

**Shared output.** Return a tagged state, assignment and parent IDs, state version, controller epoch, release ID, attempt index, remaining corrections, used and remaining budgets, completed and outstanding requirement IDs, artifact paths or scoped URIs with digests, checks with outcomes, evidence IDs, unresolved effects, typed error and next action. Keep the summary small and expose further pages by revision-bound cursor. Never put prompts, adapter weights or training data in a routine status reply.

## Assignment state machine

| Current state or event                                                 | Consequence                                                                                                                                                                                                      |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New assignment                                                         | Validate actor, tool, grant, budgets and compatible release. If learning, return `teacher_action_required` and shadow the available authorized snapshots. If eligible, persist attempt 0 before local execution. |
| Local operation                                                        | One pending operation at a time. Check schema, epoch, grant, workspace, preconditions and remaining budget. Record the actual observation before another decision.                                               |
| Local finish or ordinary attempt exhaustion                            | Return `review_required` with the exact result and missing items. No implicit acceptance on timeout or disconnect.                                                                                               |
| Review accepts                                                         | Mark assignment completed immediately. Resume the parent and retain its open criteria. Local-only work contributes zero teacher demonstrations.                                                                  |
| Incomplete at attempt 0 or 1                                           | Persist one correction and the incremented attempt index atomically, then continue the same task on the pinned release.                                                                                          |
| Incomplete at attempt 2                                                | Fence local writes, reconcile effects, return `takeover_required` and automatically continue in the originating frontier session. A fourth local attempt is impossible.                                          |
| Runtime unavailable, incompatible release or worker failure            | Stop local work and use the same handoff immediately if safe. Infrastructure failure does not require wasting two more prompts.                                                                                  |
| Teacher or recovery finish                                             | The main session confirms completion against the request and records evidence. Close the assignment once, then consider the authorized teacher segment for learning.                                             |
| Missing input, permission, uncertain effect or exhausted parent budget | Return `blocked` with reason, owner, missing information and retry condition. Preserve state. Continue independent assignments when possible.                                                                    |
| Cancellation                                                           | Fence immediately, stop owned processes, account for any committed effects and retain cleanup ownership until discharged. Never convert cancellation into takeover or training.                                  |

A local attempt allows **32 operations and 120 seconds**, bounded further by the parent grant and remaining allowance. The maximum across three complete local attempts is 96 operations and 360 seconds of local execution. Count actual runtime and operations across restarts. Time awaiting the host is outside attempt execution time but cannot extend the parent deadline. Budget includes failed calls. A resumed attempt keeps its index, operation count, elapsed time and pending effect. Corrections are host prompts following a returned result. Internal tool calls, reconnects and duplicate feedback consume none.

The frontier remains responsible for completion if local work fails. Feed it the original request, reconciled current state, exact approved changes, failed checks, remaining requirement IDs and references to prior work. Never silently repeat a completed action. Recovery stays frontier-controlled for this assignment. The next independent task uses its own eligibility decision.

## Example

The host requests a six-axis arm, joint limits, a collision report and an exported asset through an authorized Sculta integration. Attempt 0 returns only geometry. The first correction requests the limits and collision report. Attempt 1 supplies limits. After a restart, one correction remains. The second asks for collision checks and an export of the revised scene. The export succeeds but the report is missing. The controller verifies the export receipt and hands the same scene back to the host. The host performs the missing checks, updates the export only if necessary and checks all four requirements. Only its successful recovery actions, paired with that partial scene, can teach the adapter. This is an acceptance scenario, not a reported execution.

## Connector and retry rules

Bind the handshake to `specialist_assign` and authenticated reconnect, without a sixth public control operation. Both connectors use the same transcript. They must demonstrate these five capabilities through supported host integration points before enabling delegation for that client.

| Capability      | Required behavior                                                                                                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session binding | Bind the OS principal, host identity, logical conversation, canonical workspace and assignment. Keep the proof in the trusted connector. Never put it in model-visible arguments.            |
| Observation     | Supply a pre-decision snapshot before the frontier chooses its action, then the observable action and its receipt. Without the first event there is no valid shadow or training pair.        |
| Review          | Deliver a result once logically using its assignment, version and digest. Submit the host verdict against that digest. A stale verdict cannot correct or accept a newer result.              |
| Continuation    | Consume the next action automatically until the host must reason, a concrete blocker occurs, the user cancels or the task completes. Reconnect by reading status before issuing any command. |
| Takeover        | Resume the original frontier conversation with reconciled state. A connector unable to prove this capability cannot start a local-first assignment.                                          |

For a learning assignment, `specialist_assign` supplies the first snapshot. Before later teacher decisions, `specialist_step` with a pre-decision event starts the next shadow. For an IA-executed action, the teacher submits a typed intent and waits for its receipt. For host-mediated execution, record the prepared intent, obtain a single effect ID, dispatch through the authorized host adapter and attach its observation to that ID. An uncertain delivery always enters reconciliation. A local agent can propose these intents but cannot forge a teacher event, host verdict or external receipt.

The following is an illustrative transcript of the Sculta scenario. IDs are shortened. It describes the future protocol and contains no real project data.

| Event                                                             | Persisted state                                                                                               | Next owner                        |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Assign `A7` with four criteria, release `R10` at count 100        | Attempt 0, corrections remaining 2, controller epoch 1                                                        | Local                             |
| Result `V4` has geometry only, incomplete review `F1`             | Attempt 1, remaining 1. Store `F1` before resuming.                                                           | Local                             |
| Restart and redelivery of `F1`                                    | Recover the same attempt and artifacts. Reject the old execution epoch. Return the existing receipt for `F1`. | Local after safe reacquisition    |
| Limits present, incomplete review `F2`                            | Attempt 2, remaining 0                                                                                        | Local                             |
| Export receipt `E8`, missing report, incomplete review `F3`       | Takeover pending. Preserve `E8`. No third correction.                                                         | Coordinator fences and reconciles |
| Original host completes the report and confirms all four criteria | Completed. A single eligible demonstration for `A7` starts from the reconciled scene and references `E8`.     | Frontier resumes parent           |

The next task reads the installed head again. A single takeover changes neither the threshold nor the active weights. A failed worker or invalidated permission is a separate operational condition.
