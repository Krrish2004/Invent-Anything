import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { inventionArchitecture } from "../../domain/invention/inventionArchitecture.js";
import { billOfMaterials } from "../../domain/invention/inventionBillOfMaterials.js";
import { inventionBrief } from "../../domain/invention/inventionBrief.js";
import { inventionDiagram } from "../../domain/invention/inventionDiagram.js";
import { liveClaims } from "../../domain/invention/inventionClaims.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { findNode } from "../../domain/invention/inventionModel.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import {
  inventionDetail,
  inventionRows,
  projectInvention,
} from "../../domain/invention/inventionProjection.js";
import type { inspectInventionInputSchema } from "../../domain/invention/inventionRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { inventionHtml } from "../../domain/invention/inventionHtml.js";
import { subtreeDigest } from "../../domain/invention/inventionMount.js";
import { inventionPlanMarkdown } from "../../domain/invention/inventionPlanMarkdown.js";
import { inventionReport } from "../../domain/invention/inventionReport.js";
import { estimateRatios } from "../../domain/invention/inventionSizeAdvice.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { postOrder } from "../../domain/invention/inventionTreeShape.js";
import { inventionWaves } from "../../domain/invention/inventionWaves.js";
import { err, ok } from "../../domain/result.js";
import type { Result } from "../../domain/result.js";
import { changedBuildNodes } from "./InventionBuildWorkflow.js";
import { impactView } from "./InventionImpactView.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";

/** Parsed input of the inspect tool, defaults applied. */
export type InspectInventionRequest = z.output<
  typeof inspectInventionInputSchema
>;

type Extras = Pick<
  InventionResult,
  | "rows"
  | "detail"
  | "brief"
  | "diagram"
  | "events"
  | "waves"
  | "unschedulable"
  | "report"
  | "claims"
  | "plan"
  | "architecture"
  | "html"
  | "subtree_digest"
  | "impact"
  | "bill_of_materials"
>;
/** Optional inputs of the claims view. */
export type InspectionSources = {
  readonly claims?: readonly InventionClaim[];
  readonly now?: () => Date;
};
type Failure = AnalysisError | InventionViolation;

const ROOT_ID = "1";

const missingNodeId = (view: string): Failure =>
  new AnalysisInputError(
    "inspect_invention",
    { userMessage: `view ${view} needs node_id.` },
    [{ path: ["node_id"], reason: "missing_argument" }],
  );

const historyRows = (
  events: readonly InventionEvent[],
  limit: number,
): NonNullable<InventionResult["events"]> =>
  events.slice(-limit).map(({ revision, at, operation, command }) => ({
    revision,
    at,
    operation,
    node_id:
      command.kind === "start"
        ? null
        : command.kind === "insert"
          ? command.anchor
          : command.node_id,
  }));

const documentView = (
  view: string,
  ledger: InventionLedger,
  statuses: ReturnType<typeof inventionStatuses>,
): Extras | undefined =>
  view === "plan"
    ? { plan: inventionPlanMarkdown(ledger, statuses) }
    : view === "html"
      ? { html: inventionHtml(ledger, statuses) }
      : view === "bom"
        ? { bill_of_materials: billOfMaterials(ledger, statuses) }
        : undefined;

const viewExtras = (
  ledger: InventionLedger,
  request: InspectInventionRequest,
  events: readonly InventionEvent[] | undefined,
  sources: InspectionSources & { readonly stale: ReadonlySet<string> },
): Result<Extras, Failure> => {
  const { view, node_id: nodeId } = request;
  if (view === "summary") return ok({});
  const statuses = inventionStatuses(ledger, sources.stale);
  if (view === "architecture")
    return ok({ architecture: inventionArchitecture(ledger, statuses) });
  if (view === "diagram")
    return ok({ diagram: inventionDiagram(ledger, statuses) });
  if (view === "history")
    return ok({ events: historyRows(events ?? [], request.limit) });
  if (view === "waves") return ok(inventionWaves(ledger, statuses));
  if (view === "report")
    return ok({ report: inventionReport(ledger, statuses, events) });
  const document = documentView(view, ledger, statuses);
  if (document !== undefined) return ok(document);
  if (view === "claims")
    return ok({
      claims: liveClaims(sources.claims ?? [], sources.now?.() ?? new Date()),
    });
  if (view === "tree") {
    const rootId = nodeId ?? ROOT_ID;
    const found = findNode(ledger, rootId);
    return found.ok
      ? ok({ rows: inventionRows(ledger, statuses, rootId) })
      : found;
  }
  if (nodeId === undefined) return err(missingNodeId(view));
  if (view === "digest")
    return ok({ subtree_digest: subtreeDigest(ledger, nodeId, statuses) });
  if (view === "brief") {
    const brief = inventionBrief(ledger, statuses, nodeId, request.workspace);
    return brief.ok ? ok({ brief: brief.value }) : brief;
  }
  const detail = inventionDetail(ledger, statuses, nodeId);
  return detail.ok ? ok({ detail: detail.value }) : detail;
};

/** Inspect a ledger read-only: a summary, tree, node, brief, diagram or event history, optionally re-hashing built files. */
// oxlint-disable-next-line eslint/max-params -- events and sources extend the original four parameters
export const inspectInventionLedger = async (
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  request: InspectInventionRequest,
  events?: readonly InventionEvent[],
  sources: InspectionSources = {},
): Promise<Result<InventionResult, Failure>> => {
  const modified_nodes = request.verify_files
    ? await changedBuildNodes(
        probe,
        request.workspace,
        ledger,
        postOrder(ledger.nodes),
      )
    : undefined;
  const stale = new Set(modified_nodes);
  const extras: Result<Extras, Failure> =
    request.view === "impact"
      ? await impactView(probe, ledger, request)
      : viewExtras(ledger, request, events, { ...sources, stale });
  if (!extras.ok) return extras;
  const { rows, detail, ...added } = extras.value;
  const projected = projectInvention(ledger, {
    ...(rows !== undefined && { rows }),
    ...(detail !== undefined && { detail }),
    ...(modified_nodes !== undefined && { modified_nodes, stale }),
  });
  const ratios = estimateRatios(ledger, inventionStatuses(ledger, stale));
  return ok({
    ...projected,
    progress: { ...projected.progress, estimate_ratios: ratios },
    ...added,
  });
};
