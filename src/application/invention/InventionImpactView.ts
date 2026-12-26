import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { impactOf } from "../../domain/invention/inventionImpact.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";

const OPERATION = "inspect_invention";

const refuse = (userMessage: string, path: string): AnalysisError =>
  new AnalysisInputError(OPERATION, { userMessage }, [
    { path: [path], reason: "invalid_value" },
  ]);

/** The impact view: the nodes to revisit after the files changed since a git ref. */
export const impactView = async (
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  request: { readonly workspace: string; readonly since?: string },
): Promise<Result<Pick<InventionResult, "impact">, AnalysisError>> => {
  const { since } = request;
  if (since === undefined)
    return err(
      new AnalysisInputError(
        OPERATION,
        { userMessage: "view impact needs since, a git ref." },
        [{ path: ["since"], reason: "missing_argument" }],
      ),
    );
  if (probe.changedSince === undefined)
    return err(refuse("This probe cannot list changed files.", "view"));
  const files = await probe.changedSince(request.workspace, since, OPERATION);
  if (!files.ok) return files;
  return ok({
    impact: { files: [...files.value], ...impactOf(ledger, files.value) },
  });
};
