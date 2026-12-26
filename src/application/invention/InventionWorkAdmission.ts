import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { Result } from "../../domain/result.js";
import { recoverAtEntry } from "./InventionActiveRunsEntry.js";
import { whenBudgetAllows } from "./InventionBudget.js";
import { whenBuildMatches } from "./InventionBuildSkew.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { whenMemoryAllows, type GateLabel } from "./InventionResourceGate.js";
import { recordToolRun } from "./InventionToolCosts.js";

interface Work {
  readonly workspace: string;
  readonly operation: string;
  readonly label: GateLabel;
  readonly starts: boolean;
  readonly concurrency?: number;
  readonly paid?: boolean;
}

type Outcome = Promise<Result<InventionResult, AnalysisError>>;

/** Plan and dispatch already recover after their readiness checks, including inside invent. */
const recoveryAtAdmission = (work: Work): boolean => {
  if (!work.starts) return false;
  switch (work.operation) {
    case "reverify_invention":
    case "survey_invention_tests":
    case "harden_invention":
      return true;
    case "repair_invention":
    case "verify_invention":
      return work.paid === true;
    default:
      return false;
  }
};

/** A preview must leave claims, active runs and accounting untouched. */
const admitted = async (
  context: InventionServiceContext,
  work: Work,
  run: (width: number) => Outcome,
  width: number,
): Outcome => {
  const { operation, workspace, starts } = work;
  if (recoveryAtAdmission(work))
    await recoverAtEntry(context, workspace, operation);
  const result = await run(width);
  return operation === "plan_invention" || operation === "dispatch_invention"
    ? recordToolRun(context, { operation, workspace, apply: starts }, result)
    : result;
};

/** Gate public calls once. Nested rounds account for their own spend inside invent. */
export const admitWork = (
  context: InventionServiceContext,
  work: Work,
  run: (width: number) => Outcome,
): Outcome => {
  const guarded = () =>
    whenMemoryAllows(context.probe, work, (width) =>
      admitted(context, work, run, width),
    );
  if (!work.paid) return guarded();
  return whenBuildMatches(context.probe, work, () =>
    whenBudgetAllows(context, work, guarded),
  );
};
