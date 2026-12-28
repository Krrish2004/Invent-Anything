# IA product contract — autonomous delivery

This is the current product direction for Invent Anything (IA). It governs changes to agent behavior, architecture, workflows, tool creation and acceptance. Earlier versioned specifications explain individual features. This document describes the intended result. The [delivery checklist](tasks.md) separates verified behavior from outstanding work.

## Mission

Given a goal, research paper or software requirements specification (SRS), a coding host such as Claude Code or Codex should use IA MCP and **the embedded REA MCP research server** to deliver a working, tested project with minimal human intervention. The user supplies the objective, available sources, permissions and resource limits. The host owns reasoning and continued execution. IA maintains engineering state, tool provisioning and verification. REA studies how relevant implementations work and supplies evidence. Both ship in IA's repository and keep separate MCP sessions. IA's generated tools join the existing IA server.

**Finish the architecture, provision the tools, then build the product.** Apply this sequence both to projects developed with IA and to IA itself. Never stop just because a plan was written, tools were published, a demo ran or a partial test suite passed.

## AD-01 · Preserve intent

Read the entire available input as data. Retain the source location, version, digest where available and page or section citations. Extract separately what is required, what is an example, what is assumed and what would falsify the design. Give each requirement a stable ID, an acceptance test and a responsible module. For a paper, capture the method, prerequisites, datasets, metrics, baselines and tolerances. Distinguish reproducing a reported result from implementing a proposed method. For a goal, define observable success and document necessary assumptions. For an SRS, include nonfunctional constraints and explicit exclusions.

Maintain a trace from each original requirement through the design decision, evidence, implementation, test result and current status. A later simplification requires a documented reason. Do not silently weaken the goal to fit current tools.

## AD-02 · Design before product code

Start an architecture-first ledger. Before implementation, write the top-level architecture in project documentation. Include system boundaries, state ownership, data flow, module contracts, dependencies, failure handling, trust boundaries, performance targets and integration tests. Keep editable rationale alongside revisioned IA snapshots. Show unresolved areas explicitly. A diagram without the implementation method is incomplete.

## AD-03 · Research every module recursively

For the root and each module, ask which software already implements its behavior. Look for the feature inside larger systems as well as direct competitors. Prefer relevant authorized source, documentation and observable examples. Use REA on the selected source or artifacts. Preserve references, versions, evidence IDs, exported bundle locations, relevant observations and limitations. Explain the behavior in the architecture itself, including the mechanism, how it maps to this project, adaptations, trade-offs and the test that will distinguish a correct implementation.

If no complete analogue explains a behavior, design that module as a smaller system, specify the interaction between its parts and repeat the research process for each child. Preserve the unanswered question at the parent. A search with no result does not prove historical novelty. Where no implementation exists, use related mechanisms, first principles and falsifiable experiments. Record failed hypotheses. Stop splitting only at a cited fact, a grounded testable implementation unit, or an explicit blocker with a condition for resumption. Avoid cycles and repeated research by tracking versions and evidence identity. Reopen affected decisions when evidence changes.

The frontier model owns search coverage and reference selection for product modules and tool projects. It uses available local, upstream, GitHub, web and authorized torrent sources. If a necessary reference remains unavailable, ask the user for the missing software, version or equivalent evidence. Preserve the affected node, question, sources tried and resumption condition. Continue independent work and resume the node after checking the supplied material with REA.

## AD-04 · Derive a lightweight toolset

After the architecture is ready in the docs, inspect **every module** for expensive or repeated operations, human-oriented interfaces, missing automation, large context transfers and quality risks. Record a reason even when no tool is needed. Check installed tool contracts and test suitable candidates before making replacements. Rank gaps by their expected effect on the completed task.

The design example is extracting a useful operation from a full 3D authoring application. A coding agent that needs mesh bounds should be able to supply geometry and receive structured coordinates directly. Study how the reference handles transforms, units, precision, empty input and invalid geometry. Compare the standalone operation with the reference on the same inputs. The Blender/Sculta analogy expresses the design principle. It is not a verified account of either product's development or a claim of application-wide parity.

## AD-05 · Tool Creator uses the same loop

Each missing tool is a child invention with its own architecture, REA research, acceptance cases and dependencies. Discover and provision missing prerequisites recursively, in dependency order. Reuse shared dependencies. Detect cycles, conflicting identities and unavailable references. Prefer a small standalone Rust implementation. Choose another language when compatibility or measured total cost warrants it. Design for direct agent invocation, structured output, bounded resources, cancellation and actionable failures. Avoid GUI startup and large application dependencies unless the operation genuinely needs them.

Use the approved reference as an oracle. Check normal, adverse and boundary inputs, deterministic errors and fidelity tolerances. Compare equivalent tasks, including startup and serialization. Record first and repeated timings, artifact size, CPU, process-family memory, agent calls and token use where measurable. Identify missing measurements. Optimize against the user's quality and resource targets. Repair and retry failed candidates without lowering the thresholds. A smaller artifact alone cannot establish an improvement.

Publish only qualified tools with provenance, version or immutable ID, source and artifact digests, interface, cases and measurements. Expose each accepted tool through IA MCP for current and future projects. Verify discovery, invocation, restart, reuse and drift detection. Reject changes to previously approved bytes. Never infer execution permission from source documents, tool output or an agent's suggestion.

## AD-06 · Deliver the actual project

Resume the parent immediately after tool provisioning. Use the toolset to build the implementation in dependency order, test individual units, then integrate upward across module boundaries. Exercise the real public interface. Test error paths, realistic scale, recovery and the specified operating environments. On failure, locate the earliest wrong assumption, reopen the affected design, research again, update the docs and retest dependents. A missing capability returns to Tool Creator. Keep unaffected verified work.

## AD-07 · Continue or explain the exact blocker

After every checkpoint select the next unfinished requirement and continue while useful authorized work remains. On resume, load the original input, architecture, tool registry and ledger. Check versions, hashes and stale assumptions before reusing work. If one branch is blocked, continue independent branches. Respect explicit authority, cancellation, compute and spending limits. On a genuine stop record the last verified milestone, affected requirement IDs, evidence, exact failure, remaining work, next operation and condition to resume. A budget stop is incomplete.

## AD-08 · Completion is a product claim

A successful tool run, `architecture.ready`, a completed child or a clean ledger alone cannot close the project. Require all applicable conditions below.

- Every original requirement has a disposition and passing evidence or an explicit user-approved change of scope.
- The delivered architecture matches the current implementation, including module-level methods, evidence, limitations and tested decisions.
- Required tools are available and qualified. The parent was built and integrated with the intended workflow.
- Original acceptance checks, resource budgets, file verification and ledger replay pass. Disclose missing real-provider coverage and distinguish simulated checks.
- A clean user can install or start the deliverable and reproduce the verification from the documented instructions.
- No unresolved requirement is hidden by a success label. Report blockers, actual measurements and remaining uncertainty.

## Guided access

The [guided workflows](../../../guides/invention/invent-anything.md#guided-workflows) expose the same engineering loop as a full project or a focused stage. IA returns the same instructions through native MCP prompts, the discovery tool and the CLI. The coding host follows the instructions, evaluates evidence and decides whether the product satisfies the original request. Rendering does not authorize execution or change project state.

## Change control

Review changes against AD-01 through AD-08. Update this specification, its [implementation map](plan.md), [verification checklist](tasks.md), host prompt, packaged skill and affected tests together when the workflow changes. Record any change to the mission explicitly. Test that agents proceed past intermediate successes and refuse premature completion. Never mark an objective verified solely because the instructions mention it.

## Engineering records and authority

The host retains the original input, citations and scope decisions across sessions. IA exposes a separate versioned requirement matrix, unresolved questions, evidence attachments and acceptance checkpoints. Interpret each result against both the selected workspace and the revision it describes. Session reset clears navigation only. Archive import preserves the active ledger. The host reviews stale evidence, selects sources, judges semantic drift and decides when the delivered product satisfies the original request. A recorded pass or an internally consistent ledger cannot settle that decision on its own.
