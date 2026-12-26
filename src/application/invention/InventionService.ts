import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import * as requests from "../../domain/invention/inventionRequests.js";
import { newDecisionGuard } from "../../domain/invention/inventionNamedPaths.js";
import { amendGuard } from "../../domain/invention/inventionAmend.js";
import { splitInPlaceGuard } from "../../domain/invention/inventionSplitInPlace.js";
import type { InventionDecisionInput } from "../../domain/invention/inventionDecision.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { inspectInWorkspace } from "./InventionInspectWorkflow.js";
import { proposeInWorkspace } from "./InventionProposalWorkflow.js";
import {
  changeInWorkspace,
  scopeOf,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { recordKnowledgeInWorkspace } from "./InventionEvidenceCheck.js";
import { InventionMaintenanceService } from "./InventionMaintenanceService.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import {
  handleInventionRequest,
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

export type { InventionLedgerStore } from "./InventionServiceSupport.js";

type Outcome = Promise<Result<InventionResult, AnalysisError>>;

const guardOf = (nodeId: string, decision: InventionDecisionInput) => {
  if (decision.kind === "amend") return amendGuard(nodeId, decision);
  if (decision.kind === "split_in_place")
    return splitInPlaceGuard(nodeId, decision);
  return newDecisionGuard(nodeId, decision);
};

/** The application service shared by the CLI and MCP invention tools. */
export class InventionService {
  readonly #context: InventionServiceContext;
  readonly #maintenance: InventionMaintenanceService;

  /** `queue` is shared by `withProgress` variants so they serialise with their origin. */
  constructor(
    store: InventionLedgerStore,
    probe: InventionBuildProbe,
    progress?: (event: InventionProgressEvent) => void,
    queue: WorkspaceQueue = new WorkspaceQueue(),
  ) {
    this.#context = {
      store,
      probe,
      queue,
      ...(progress && { progress }),
    };
    this.#maintenance = new InventionMaintenanceService(this.#context);
  }

  /** A service sharing this one's store, probe and queue that reports progress to `progress`. */
  withProgress(progress: (event: InventionProgressEvent) => void) {
    const { store, probe, queue } = this.#context;
    return new InventionService(store, probe, progress, queue);
  }

  /** Start an invention in a workspace that has none. */
  start(input: unknown): Outcome {
    return handleInventionRequest(
      "start_invention",
      requests.startInventionInputSchema,
      input,
      (request) => startInWorkspace(this.#context, request),
    );
  }

  /** Propose a first decomposition from a source tree, applying it on request. */
  propose(input: unknown): Outcome {
    return handleInventionRequest(
      "propose_invention_tree",
      requests.proposeInventionTreeInputSchema,
      input,
      (request) => proposeInWorkspace(this.#context, request),
    );
  }

  /** Record what a node's subject is and does. */
  recordKnowledge(input: unknown): Outcome {
    const operation = "record_invention_knowledge";
    return handleInventionRequest(
      operation,
      requests.recordInventionKnowledgeInputSchema,
      input,
      (request) => recordKnowledgeInWorkspace(this.#context, request),
    );
  }

  /** Split, end or reopen a node. */
  decide(input: unknown): Outcome {
    const operation = "decide_invention_node";
    return handleInventionRequest(
      operation,
      requests.decideInventionNodeInputSchema,
      input,
      (request) => {
        const decision = requests.decisionInputOf(request.decision);
        return changeInWorkspace(
          this.#context,
          scopeOf(operation, request),
          { kind: "decide", node_id: request.node_id, decision },
          guardOf(request.node_id, decision),
        );
      },
    );
  }

  /** Verify a node's build outside the queue, then record it if upstream held still. */
  submitBuild(input: unknown, signal?: AbortSignal): Outcome {
    return handleInventionRequest(
      "submit_invention_build",
      requests.submitInventionBuildInputSchema,
      input,
      (request) => submitBuildInWorkspace(this.#context, request, signal),
    );
  }

  /** Inspect an invention without changing it. */
  inspect(input: unknown): Outcome {
    return handleInventionRequest(
      "inspect_invention",
      requests.inspectInventionInputSchema,
      input,
      (request) => inspectInWorkspace(this.#context, request),
    );
  }

  /** Draft a node's knowledge from REA evidence about a target, recording it on request. */
  gather(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.gather(input, signal);
  }

  /** Claim a ready node for one builder, or release a claim. */
  claim(input: unknown): Outcome {
    return this.#maintenance.claim(input);
  }

  /** Append the invention's built nodes to a shared catalog. */
  publish(input: unknown): Outcome {
    return this.#maintenance.publish(input);
  }

  /** Adopt existing files: place, gather, decide, then build and reverify until complete. */
  adopt(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.adopt(input, signal);
  }

  /** Write .ia/config.json with a given or detected test runner. */
  configure(input: unknown) {
    return this.#maintenance.configure(input);
  }

  /** Switch every glue-free split to integration none in one logged batch. */
  tidy(input: unknown): Outcome {
    return this.#maintenance.tidy(input);
  }

  /** Hand ready leaves to the configured builder command and retry with the failure. */
  dispatch(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.dispatch(input, signal);
  }

  /** Plan undecided nodes with the configured planner; every answer passes IA's own validation. */
  plan(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.plan(input, signal);
  }

  /** Turn a name and goal into a built, verified invention: plan and build in rounds until complete or stuck. */
  invent(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.invent(input, signal);
  }

  /** Place new workspace files into the tree from the import graph. */
  extend(input: unknown): Outcome {
    return this.#maintenance.extend(input);
  }

  /** Rebuild stale nodes from their recorded builds, earliest first. */
  reverify(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.reverify(input, signal);
  }

  /** Run the mutation check across built leaves and brief the weak ones. */
  survey(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.survey(input, signal);
  }

  /** Strengthen tests of weak leaves and recheck them. */
  harden(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.harden(input, signal);
  }

  /** Preview or attempt bounded repairs of failing nodes. */
  repair(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.repair(input, signal);
  }

  /** Check digests and replay, optionally running the suite or the critic. */
  verify(input: unknown, signal?: AbortSignal): Outcome {
    return this.#maintenance.verify(input, signal);
  }

  /** Rank a shared catalog's entries for a query. */
  searchCatalog(input: unknown) {
    return this.#maintenance.searchCatalog(input);
  }
}
