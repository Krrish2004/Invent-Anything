import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { SurveyInventionTestsInput } from "../../domain/invention/inventionSurveyRequests.js";
import { findNode } from "../../domain/invention/inventionModel.js";
import { passingBuildId } from "../../domain/invention/inventionStatus.js";
import {
  childIdsOf,
  preOrder,
} from "../../domain/invention/inventionTreeShape.js";
import { err, ok, type Result } from "../../domain/result.js";
import { changedLeafIds } from "./InventionChangedLeaves.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { violationError } from "./InventionServiceSupport.js";

const OPERATION = "survey_invention_tests";
type Request = SurveyInventionTestsInput;

export const refuse = (path: string, userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, { userMessage }, [
      { path: [path], reason: "invalid_value" },
    ]),
  );

const isBuiltLeaf = (ledger: InventionLedger, id: string): boolean => {
  const node = ledger.nodes[id];
  const isLeaf = childIdsOf(id).every(
    (child) => ledger.nodes[child] === undefined,
  );
  return (
    node?.decision?.kind === "buildable" &&
    isLeaf &&
    passingBuildId(node) !== null
  );
};

export const targetsOf = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  request: Request,
): Promise<Result<readonly string[], AnalysisError>> => {
  const { node_ids: named, changed_since: ref } = request;
  if (named === undefined && ref === undefined)
    return ok(preOrder(ledger.nodes).filter((id) => isBuiltLeaf(ledger, id)));
  for (const id of named ?? []) {
    const node = findNode(ledger, id);
    if (!node.ok) return err(violationError(OPERATION, node.error));
    if (passingBuildId(node.value) === null || node.value.build === null)
      return refuse("node_ids", `Node ${id} has no passing build to survey.`);
  }
  if (ref === undefined) return ok(named ?? []);
  const changed = await changedLeafIds(context.probe, ledger, {
    workspace: request.workspace,
    ref,
    operation: OPERATION,
  });
  if (!changed.ok) return changed;
  if (named === undefined)
    return ok(changed.value.filter((id) => isBuiltLeaf(ledger, id)));
  const picked = new Set(named);
  for (const id of changed.value) if (isBuiltLeaf(ledger, id)) picked.add(id);
  return ok(preOrder(ledger.nodes).filter((id) => picked.has(id)));
};

/** The refusal for a request this server cannot honor, or undefined. */
export const unsupported = (
  context: InventionServiceContext,
  request: Request,
) => {
  const { store } = context;
  if (request.isolate && context.probe.sandbox === undefined)
    return refuse(
      "isolate",
      "This server cannot isolate checks: the probe lacks sandbox.",
    );
  if (request.concurrency > 1 && !request.isolate)
    return refuse(
      "concurrency",
      "concurrency above 1 requires isolate: true, because parallel mutation of shared files is unsafe.",
    );
  if (request.resume && store.readSurveyRows === undefined)
    return refuse(
      "resume",
      "This server cannot resume a survey: the store lacks readSurveyRows.",
    );
  return undefined;
};
