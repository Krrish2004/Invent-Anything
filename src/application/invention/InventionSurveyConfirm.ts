import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisCancelledError } from "../../domain/analysisErrorCore.js";
import type { SurveyInventionTestsInput } from "../../domain/invention/inventionSurveyRequests.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  nodeOutcome,
  type PendingConfirmation,
  type SurveyedNode,
  type Unconfirmed,
} from "./InventionSurveyNode.js";

const KILLED = "killed when re-run alone in the workspace";

/**
 * Re-run each survivor of a node once more, one at a time, in the workspace itself.
 * A survivor the tests kill there is unconfirmed: it counts as killed and leaves the brief.
 * A confirmation that cannot run keeps the survivor and says so in a limitation.
 */
export const confirmNode = async (
  context: InventionServiceContext,
  request: SurveyInventionTestsInput,
  pending: PendingConfirmation,
  signal?: AbortSignal,
): Promise<Result<SurveyedNode, AnalysisError>> => {
  const { confirmMutant } = context.probe;
  const { node, run, files, timeoutMs } = pending;
  const command = node.build?.test_command ?? [];
  const unconfirmed: Unconfirmed[number][] = [];
  const kept: (typeof run.survivors)[number][] = [];
  const limitations: string[] = [];
  const aborted = () => signal?.aborted === true;
  for (const survivor of run.survivors) {
    if (aborted()) break;
    if (confirmMutant === undefined) {
      kept.push(survivor);
      continue;
    }
    const { file, line, operator, column, original, replacement } = survivor;
    const site = {
      ...(column === undefined ? {} : { column }),
      ...(original === undefined ? {} : { original }),
      ...(replacement === undefined ? {} : { replacement }),
    };
    const confirmed = await confirmMutant.call(
      context.probe,
      request.workspace,
      { file, line, operator, ...(column === undefined ? {} : { column }) },
      command,
      { timeoutMs, ...(signal === undefined ? {} : { signal }) },
    );
    if (confirmed.ok && !confirmed.value.survived)
      unconfirmed.push({ file, line, operator, ...site, reason: KILLED });
    else {
      kept.push(survivor);
      if (!confirmed.ok) {
        if (aborted()) return err(confirmed.error);
        limitations.push(
          `Node ${node.node_id}: the survivor at ${file}:${line}${column === undefined ? "" : `:${column}`} (${operator}) could not be confirmed in the workspace: ${confirmed.error.userMessage ?? confirmed.error.message}; it stays a survivor.`,
        );
      }
    }
  }
  if (aborted())
    return err(
      new AnalysisCancelledError("survey_invention_tests", {
        cause: signal?.reason,
      }),
    );
  const outcome = nodeOutcome({
    node,
    request,
    run: { ...run, survivors: kept },
    files,
    unconfirmed,
  });
  return ok({ ...outcome, limitations });
};
