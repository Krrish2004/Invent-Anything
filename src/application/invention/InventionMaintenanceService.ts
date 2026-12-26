import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import * as requests from "../../domain/invention/inventionRequests.js";
import type {
  InventionCatalogSearchResult,
  InventionConfigureResult,
  InventionResult,
} from "../../domain/invention/inventionResults.js";
import type { Result } from "../../domain/result.js";
import {
  publishInWorkspace,
  searchInCatalog,
} from "./InventionCatalogWorkflow.js";
import { claimInWorkspace } from "./InventionClaimWorkflow.js";
import { configureInWorkspace } from "./InventionConfigureWorkflow.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
import { extendInWorkspace } from "./InventionExtendWorkflow.js";
import { gatherInWorkspace } from "./InventionGatherWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { handleInventionRequest } from "./InventionServiceSupport.js";
import { planInWorkspace } from "./InventionPlanWorkflow.js";
import { planInventionInputSchema } from "../../domain/invention/inventionPlanRequests.js";
import { inventInWorkspace } from "./InventionInventWorkflow.js";
import { inventInputSchema } from "../../domain/invention/inventionInventRequests.js";
import { tidyInWorkspace } from "./InventionTidyWorkflow.js";
import { repairInventionInputSchema } from "../../domain/invention/inventionRepairRequests.js";
import { repairInWorkspace } from "./InventionRepairWorkflow.js";
import { repairNode } from "./InventionRepairLeaf.js";
import { journaledFailures } from "./InventionRunJournal.js";
import { admitWork } from "./InventionWorkAdmission.js";
import {
  handleAdopt,
  handleHarden,
  handleReverify,
  handleSurvey,
  handleVerify,
} from "./InventionMaintenanceWork.js";

type Outcome = Promise<Result<InventionResult, AnalysisError>>;

/** The maintenance and agent tools of the invention service, over one shared context. */
export class InventionMaintenanceService {
  readonly #context: InventionServiceContext;

  constructor(context: InventionServiceContext) {
    this.#context = context;
  }

  /** Draft a node's knowledge from REA evidence about a target, recording it on request. */
  gather(input: unknown, signal?: AbortSignal): Outcome {
    return handleInventionRequest(
      "gather_invention_knowledge",
      requests.gatherInventionKnowledgeInputSchema,
      input,
      (request) => gatherInWorkspace(this.#context, request, signal),
    );
  }

  /** Claim a ready node for one builder, or release a claim. */
  claim(input: unknown): Outcome {
    return handleInventionRequest(
      "claim_invention_node",
      requests.claimInventionNodeInputSchema,
      input,
      (request) => claimInWorkspace(this.#context, request),
    );
  }

  /** Append the invention's built nodes to a shared catalog. */
  publish(input: unknown): Outcome {
    return handleInventionRequest(
      "publish_invention_to_catalog",
      requests.publishInventionInputSchema,
      input,
      (request) => publishInWorkspace(this.#context, request),
    );
  }

  /** Adopt existing files: place, gather from source, decide, then build and reverify until complete. */
  adopt(input: unknown, signal?: AbortSignal): Outcome {
    return handleAdopt(this.#context, input, signal);
  }

  /** Write .ia/config.json with a given or detected test runner; works before any invention exists. */
  configure(
    input: unknown,
  ): Promise<Result<InventionConfigureResult, AnalysisError>> {
    return handleInventionRequest(
      "configure_invention",
      requests.configureInventionInputSchema,
      input,
      (request) => configureInWorkspace(this.#context, request),
    );
  }

  /** Switch every glue-free split to integration none in one logged batch. */
  tidy(input: unknown): Outcome {
    return handleInventionRequest(
      "tidy_invention_tree",
      requests.tidyInventionTreeInputSchema,
      input,
      (request) => tidyInWorkspace(this.#context, request),
    );
  }

  /** Hand ready leaves to the configured builder command, submit them and retry with the failure. */
  dispatch(input: unknown, signal?: AbortSignal): Outcome {
    return handleInventionRequest(
      "dispatch_invention",
      requests.dispatchInventionInputSchema,
      input,
      (request) =>
        admitWork(
          this.#context,
          {
            ...request,
            operation: "dispatch_invention",
            label: "builders",
            paid: true,
            starts: request.apply,
          },
          () => dispatchInWorkspace(this.#context, request, signal),
        ),
    );
  }

  /** Plan every node that needs knowledge or a decision with the configured planner, validating each answer. */
  plan(input: unknown, signal?: AbortSignal): Outcome {
    return handleInventionRequest(
      "plan_invention",
      planInventionInputSchema,
      input,
      (request) =>
        admitWork(
          this.#context,
          {
            ...request,
            operation: "plan_invention",
            label: "planners",
            paid: true,
            starts: request.apply,
          },
          async () => {
            const previous = request.apply
              ? await journaledFailures(
                  this.#context,
                  request.workspace,
                  "plan_invention",
                )
              : new Map<string, string>();
            return planInWorkspace(this.#context, request, signal, {
              previous,
            });
          },
        ),
    );
  }

  /** Start or resume an invention, then plan and build in rounds until complete or stuck, and verify. */
  invent(input: unknown, signal?: AbortSignal): Outcome {
    return handleInventionRequest(
      "invent",
      inventInputSchema,
      input,
      (request) =>
        admitWork(
          this.#context,
          {
            workspace: request.workspace,
            operation: "invent",
            label: "planners",
            starts: true,
            paid: true,
          },
          () => inventInWorkspace(this.#context, request, signal),
        ),
    );
  }

  /** Place new workspace files into the tree from the import graph, inserting them on request. */
  extend(input: unknown): Outcome {
    return handleInventionRequest(
      "extend_invention_tree",
      requests.extendInventionTreeInputSchema,
      input,
      (request) => extendInWorkspace(this.#context, request),
    );
  }

  /** Rebuild stale nodes from their recorded builds, earliest in build order first. */
  reverify(input: unknown, signal?: AbortSignal): Outcome {
    return handleReverify(this.#context, input, signal);
  }

  /** Run the mutation check across built leaves and brief the weak ones. */
  survey(input: unknown, signal?: AbortSignal): Outcome {
    return handleSurvey(this.#context, input, signal);
  }

  /** Survey and strengthen weak leaves under one budget. */
  harden(input: unknown, signal?: AbortSignal): Outcome {
    return handleHarden(this.#context, input, signal);
  }

  /** Find the failed nodes, and try a repair only on request. */
  repair(input: unknown, signal?: AbortSignal): Outcome {
    return handleInventionRequest(
      "repair_invention",
      repairInventionInputSchema,
      input,
      (request) =>
        admitWork(
          this.#context,
          {
            ...request,
            operation: "repair_invention",
            label: "builders",
            starts: request.apply,
            paid: true,
          },
          () =>
            repairInWorkspace(
              this.#context,
              request,
              { repair: repairNode },
              signal,
            ),
        ),
    );
  }

  /** Check digests and replay, optionally running tests and the critic. */
  verify(input: unknown, signal?: AbortSignal): Outcome {
    return handleVerify(this.#context, input, signal);
  }

  /** Rank a shared catalog's entries for a query. */
  searchCatalog(
    input: unknown,
  ): Promise<Result<InventionCatalogSearchResult, AnalysisError>> {
    return handleInventionRequest(
      "search_invention_catalog",
      requests.searchInventionCatalogInputSchema,
      input,
      (request) => searchInCatalog(this.#context, request),
    );
  }
}
