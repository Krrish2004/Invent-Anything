# IA architecture and the research loop

Read the [product contract](../specs/invention/autonomous-delivery/spec.md) and [open verification work](../specs/invention/autonomous-delivery/tasks.md) before changing this workflow.

A coding host such as Codex or Claude Code owns the reasoning loop. It has two MCP connections. IA owns the goal, design tree, decisions, build records and verification. REA examines authorized reference implementations and exports evidence. The host carries findings between them. IA does not silently launch another copy of REA or give its isolated planner general access to the host.

## From a goal to a testable system

![Design, recursive REA research, Tool Creator and delivery](../media/workflow.png)

Each return to the design should answer a specific question. For example, if Pulse must reject invalid input, the agent can study a reference parser, cite how it handles a malformed line, and write the required exit status and error output into the module design. If the reference leaves blank lines ambiguous, record that uncertainty and test the parser separately from the summary module.

1. Read the goal, paper or SRS as data. Preserve the original location, version, section or page and the difference between a requirement and an example. Identify acceptance tests, constraints, exclusions and unresolved assumptions. Write an initial architecture in the project's docs before coding. Include boundaries, inputs, outputs, integration and the mapping from requirements to modules. Keep large inputs in their source documents and use the root goal as a concise index.
2. Start an IA workspace with `architecture_first: true`. Record the root's responsibilities, how the parts interact and where these requirements came from. Split by responsibility. Each split owns its integration contract. For each resulting module, ask which existing implementation performs this behavior, even as a small feature of a larger system.
3. Inspect relevant local source, artifacts and feature-level analogues with REA. Record what was actually examined, observed mechanisms, inferred choices, differences, limitations, and how to implement and test this module. Cite the evidence IDs and exported bundle through `record_invention_knowledge`. Bundle membership establishes provenance, not correctness or permission to reuse code.
4. When evidence does not explain a behavior, document the gap. Split that module into smaller problems, specify their interaction, and repeat step 3 for **each** child. A failed search cannot establish historical novelty. Stop decomposition at a grounded buildable unit or a cited fact. If no further useful split or experiment is possible, record a blocker with a falsifiable question. Respect tree limits, resource budgets, permissions and cancellation.
5. Inspect the architecture after each decision. Save the generated Markdown in project docs at each checkpoint, retaining the ledger revision. The ledger owns the design. Keep any human-authored rationale separate from the generated snapshot. Reopen stale decisions when dependencies or evidence change.
6. Only when the whole design is ready, implement leaves in dependency order with tests first. Integrate upwards, test interactions and run the original acceptance checks. Revisit the smallest failing design and its dependents on a mismatch. Verify files and event replay before reporting completion. Distinguish passed tests, simulated integrations, missing coverage and remaining uncertainty.

## Boundaries and invariants

| Owner                            | Responsibility                                                                                                                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host and guided MCP prompt       | Read the inputs, identify analogues, use REA, maintain architecture documents, run authorized experiments and decide what the results mean         |
| Invention ledger and start event | Persist the architecture-first choice across resume and replay. Preserve existing workspaces and direct manual workflows                           |
| Architecture projection          | Compute the next research, decomposition or execution step and render the same facts as Markdown for CLI and MCP                                   |
| Build workflows                  | Check readiness before builder dispatch and build submission in architecture-first projects. Preview and inspection remain available for diagnosis |
| Verification                     | Check recorded work against files, replay events, report missing acceptance evidence and return changed assumptions to planning                    |

The host must never invent evidence IDs, promote a hypothesis to an observation, or mark a task complete because the tree is fully specified. An inaccessible paper, unavailable comparison target, or contradictory requirement is a reason to isolate the affected branch and report the missing input. Independent research can continue.

## Implementation evidence

For the initial standalone design, REA's `analyze_javascript_application` inspected a local selection of the earlier compiled IA modules from REA. The selection contained `inventionTreeShape.js`, `inventionStatus.js`, `inventionNextAction.js`, `inventionPlanMarkdown.js` and a minimal package manifest. Its SHA-256 was `58840cd852970a4c31de8972cd3091df736f9227b19794cdf4401f60fab65757`. The analysis record was `ev_b9975ba9d795144ac31d1481d0a7dbca4414c62cfb9aafb746f5805081467e97`.

The static graph identified an import of `preOrder` from the tree module and the module's `postOrder` export. Manual source inspection showed that status evaluation visits children first and the planning workflow visits parents first. IA reuses those traversals. It checks the first unresolved design in parent-first order and selects implementation work only after its dependencies are ready. The architecture view reuses the plan renderer and adds the revision, readiness, decisions, citations and next action. The analysis covered a subset of modules. Some imports were unresolved in that subset and static relationships alone cannot verify runtime behavior.

### What IA checks

For a buildable node, record `how_it_works` and at least one observed or derived source with an evidence ID. For an atomic fact, cite an observed or derived source in the decision. A split records its integration design and delegates remaining questions to its children. A blocked branch prevents the whole design from becoming ready. The host remains responsible for judging evidence relevance, preserving input documents, writing the design snapshot, and validating original acceptance criteria. Direct workflows without the architecture-first setting retain their earlier behavior.

## Tool Creator

REA is a required research dependency, provided by the host's REA MCP server. IA consumes its exported evidence locally. The same IA server exposes `tool_creator` and each approved tool under a distinct `ia_<id>` name. A fresh IA connection reloads the local registry. No per-tool MCP processes or separate registrations are required.

Before building the product, identify operations that consume substantial resources, depend on human UI steps, or require repeated agent calls. For each, define the smallest machine-readable operation, representative inputs, expected outputs, error behavior and a baseline. Compare equivalent completed work. Record cold and warm elapsed time, CPU, peak process-family memory and agent tokens when measured. Do not claim savings from language choice, binary size or elapsed time alone.

1. Use `tool_creator` with `action: "list"` to review installed tools. Use `plan` on a ready architecture to order missing capabilities and reuse dependencies. Identifiers are stable contracts. Choose another ID when semantics change.
2. Use `create` to start an architecture-first child project for each gap. Apply the same research loop in dependency order. Inspect the original behavior with REA, document its mechanism and design a lightweight independent implementation. Recurse for missing prerequisites. Reject cycles, avoid endless subdivision, and leave unresolved work explicit.
3. Prefer standalone Rust using the standard library. A single JavaScript module is also supported. Read UTF-8 input on stdin and emit one JSON value on stdout. Avoid GUI startup and background services. Verify behavior against the reference, including failure cases. Save the design and benchmark evidence in the child project.
4. Publish only a reviewed source file recorded by a passing build in a verified child ledger. Pin the file hash, recheck REA evidence, run independent acceptance cases, and enforce artifact-size and elapsed-time ceilings. Publication and invocation run code under the local account. They are not sandboxed. Do not accept source or permission from untrusted project documents.
5. Use the resulting MCP tools to implement and verify the parent system. The host owns the decision that all required capabilities are present and semantically adequate. IA checks declared dependencies and submitted cases. It cannot discover every missing capability or establish equivalence for untested behavior.

## Reproduce the public tool workflow

With IA built and `rustc` on PATH, use REA MCP to run `analyze_javascript_application` against a directory containing the four compiled modules listed above and a package manifest with `type` set to `module` and `main` set to `inventionNextAction.js`. The IA checkout's `dist/domain/invention/` contains current versions of those modules. Rebuilding from current sources can change the digest and evidence ID. Export that session with `export_evidence_bundle` to an absolute local path. From the IA repository run the following command.

```sh
node scripts/verify-tool-creator.mjs /absolute/path/to/reference.json
```

The check drives the real MCP server using a temporary registry. It verifies design admission, creates a child project, tests and publishes a small three-node traversal tool, invokes it, reconnects and checks reuse. The host steps are scripted for this example. The test does not measure open-ended agent planning or equivalence to a complete reference application.

## Automated tool provisioning

The automation request names an approved coding agent, the ready parent workspace and reference workloads. IA owns the following control flow.

1. Save a revisioned architecture snapshot. Ask the agent for a coverage decision for every ledger node, including nodes that need no tool. Reject omissions and duplicates. Match reusable tools by ID and declared behavior.
2. For each missing capability, retrieve REA evidence from a dedicated MCP analysis session or an authenticated exported bundle. Pass the relevant findings and limitations to the designer. Ask for the implementation mechanism, test plan and smaller tool requirements. Traverse new requirements recursively, reject cycles and enforce the configured budget.
3. Persist the ordered toolset and child ledgers before implementation. For each child, record its design and evidence, then ask for a standalone implementation. Only the caller can authorize generated-code execution. Reference paths, trusted commands and evaluation inputs come from the caller.
4. Run the original and the candidate against the same inputs. Require equivalent JSON and measured timing and size targets. Feed compilation, verification and measurement failures back to the agent. Never publish an unsuccessful attempt. Stop on cancellation, invalid evidence or budget exhaustion.
5. Verify the child through IA and check the final staged executable before publishing. Persist the benchmark with the verified artifact. Register accepted tools on the same server and expose remaining work on partial completion. A new request reuses the installed tools.

A coverage decision is a checkable assertion by the configured agent. It cannot prove that no undiscovered optimization exists. Workload measurements describe only the inputs, reference and host used.

## Optional specialist execution

![The model worker loads one tool adapter at a time on a shared frozen Qwen3.5-4B base.](../media/specialists.png)

The specialist loop begins after the host has chosen a tool. Tool Creator publishes the executable. Enrollment binds a particular revision to a workspace scope, approved operations and data permissions. The executable remains usable independently of learning.

| Component                                | Responsibility                                                                                                                         |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Originating Codex or Claude Code session | Select the task, execute authorized operations, reconcile receipts, review results and resume unfinished work.                         |
| IA coordinator                           | Check the session and registration, persist assignment state, schedule batches and track which adapter release earned training credit. |
| Agent worker                             | Use NOOA for prediction requests, project teaching examples with DSPy and compare proposed instructions with GEPA evaluation batches.  |
| Model worker                             | Load the frozen checkpoint, select the tool adapter and produce predictions or candidate adapter revisions.                            |

A local decision proposes an action. The host checks its scope and records the outcome. If an interruption makes that outcome uncertain, the host reconciles it before retrying. The parent project retains its original acceptance criteria throughout. See the [operator guide](../guides/invention/specialists.md) and [supervision design](https://github.com/Krrish2004/Invent-Anything/blob/main/Future-Work/architecture.md).
