import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import { defectsView } from "../../domain/invention/inventionDefectsView.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InspectInventionInput } from "../../domain/invention/inventionRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import { toError } from "./InventionBuildSubmission.js";
import { openDefectGroups } from "./InventionDefects.js";
import { inspectInventionLedger } from "./InventionInspection.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const readHistory = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
): Promise<Result<readonly InventionEvent[], AnalysisError>> => {
  const { readEvents } = context.store;
  if (readEvents !== undefined) return readEvents(workspace, operation);
  return err(
    new AnalysisInputError(
      operation,
      {
        userMessage:
          "This store keeps no event log, so history is unavailable.",
      },
      [{ path: ["view"], reason: "invalid_value" }],
    ),
  );
};

const readClaims = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
): Promise<Result<readonly InventionClaim[] | undefined, AnalysisError>> => {
  const { readClaims: read } = context.store;
  if (read !== undefined) return read(workspace, operation);
  return err(
    new AnalysisInputError(
      operation,
      { userMessage: "This store keeps no build claims." },
      [{ path: ["view"], reason: "invalid_value" }],
    ),
  );
};

const loadEvents = (
  context: InventionServiceContext,
  request: InspectInventionInput,
  operation: string,
): Promise<Result<readonly InventionEvent[] | undefined, AnalysisError>> => {
  const { workspace, view } = request;
  if (view === "history") return readHistory(context, workspace, operation);
  if (view === "report" && context.store.readEvents !== undefined)
    return readHistory(context, workspace, operation);
  return Promise.resolve(ok(undefined));
};

/** Inspect an invention without changing it. */
export const inspectInWorkspace = async (
  context: InventionServiceContext,
  request: InspectInventionInput,
): Promise<Result<InventionResult, AnalysisError>> => {
  const operation = "inspect_invention";
  const loaded = await loadInventionLedger(
    context.store,
    request.workspace,
    operation,
  );
  if (!loaded.ok) return loaded;
  const events = await loadEvents(context, request, operation);
  if (!events.ok) return events;
  const claims =
    request.view === "claims"
      ? await readClaims(context, request.workspace, operation)
      : ok(undefined);
  if (!claims.ok) return claims;
  const defects = request.view === "defects";
  const result = await inspectInventionLedger(
    context.probe,
    loaded.value,
    defects ? { ...request, view: "summary" } : request,
    events.value,
    claims.value === undefined ? {} : { claims: claims.value },
  );
  if (!result.ok) return err(toError(operation, result.error));
  if (!defects) return result;
  const groups = await openDefectGroups(context, request.workspace, operation);
  return ok({ ...result.value, defects: defectsView(groups) });
};
