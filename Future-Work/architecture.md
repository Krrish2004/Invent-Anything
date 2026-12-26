# Architecture and supervision

**Deferred.** See the [decision record](README.md) before using this design.

## Where specialists fit

The parent workflow starts with a goal, SRS or research paper. Preserve its requirements and acceptance criteria, design the architecture, then investigate each module through REA MCP from the coding host. Record evidence and implementation decisions in the architecture. If a behavior is novel, design its submodules and repeat the investigation. Separate observations, deductions and untested hypotheses. Record an experiment or concrete blocker when decomposition cannot establish feasibility.

After architecture review, inventory the tools needed before product construction. Reuse suitable tools. For each missing capability, Tool Creator follows the same recursive design and REA research process. Isolate the operations an agent needs, prefer a lightweight standalone Rust implementation where appropriate, verify behavior and measure resource use before publication. Return to the original project and deliver against its original criteria.

The proposed extension lets a tool start useful under frontier control and acquire a specialist through use. No project waits for an adapter to mature.

## What travels with a tool

- The executable, versioned operation schemas, result types and supported checks.
- An agent definition, instructions and a compact description of state needed to choose the next operation.
- A tool-specific LoRA when available, with the exact compatible base revision, tokenizer, tool version and instructions revision.
- Training configuration, progress counters and a reference to the prior working release for rollback. Keep private demonstrations and local progress outside the distributable bundle.

IA loads the shared Qwen3.5-4B base once where the runtime permits. Selecting a tool selects its adapter by identity. Keep adapters separate from the shared weights so switching tools never changes another specialist. Bind each in-flight request to its own tool and adapter revision. Serialize calls if the runtime cannot isolate concurrent adapters.

## One task from assignment to completion

The main session supplies the objective, constraints, permitted actions, relevant inputs, workspace and expected evidence. The specialist returns artifacts, a concise account of completed and outstanding work, checks, errors and a reference to resumable state.

| State | Who controls the tool | Next decision |
| --- | --- | --- |
| Learning | Frontier acts. Local predicts in parallel from the same observable input. | Remain here until the active adapter covers the configured threshold of trained examples. |
| Local attempt | Local specialist | Main session accepts the result or describes the missing work. |
| Follow-up 1 | Same local specialist and task | Accept or send a second targeted correction. |
| Follow-up 2 | Same local specialist and task | Accept or automatically transfer control to the frontier. |
| Frontier takeover | Main session directly operates the tool | Complete the remaining work or report a concrete blocker. Retain the recovery as a demonstration where allowed. |

A completed task ends immediately at any review. The limit is **one initial local attempt plus two follow-ups**, counted per assignment across restarts. Internal tool calls do not consume follow-ups. The main session makes the switch itself without waiting for the user to select another model. No new frontier session is required. The next independent assignment remains local-first if the adapter is eligible.

The controller changes who chooses the next operation. It preserves the task ID, original request, workspace, artifact references, completed effects, outstanding requirements, prompts and tool results. Stop local writes before takeover. Reconcile uncertain effects before retrying. Never repeat a completed external action merely because the controller changed. Cancellation stops work. Missing authority remains a blocker for either controller.

## Example with Sculta

The frontier asks for a six-axis arm with joint limits, a collision check and an exported asset. The specialist returns the geometry. Follow-up 1 asks for the missing limits and collision report. The specialist adds limits. Follow-up 2 asks for collision checks and an export of the revised asset. If the report is still missing, the frontier opens the same scene, completes the check and updates the export if necessary. The recovery record links the missing requirement to the exact state in which the frontier took over.
