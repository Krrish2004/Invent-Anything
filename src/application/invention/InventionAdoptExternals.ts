import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { externalLayout } from "../../domain/invention/inventionExternalLayout.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import type { InventionProposedNode } from "../../domain/invention/inventionResults.js";
import { ok, type Result } from "../../domain/result.js";
import { ADOPT_OPERATION, type AdoptRequest } from "./InventionAdoptLeaves.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** The proposal to adopt, plus the commands that decide its existing-software leaves. */
export type ExternalPlan = {
  readonly proposal: InventionProposedNode[];
  readonly commands: readonly InventionCommand[];
  /** Ids of the package leaves, which are pinned rather than adopted from source. */
  readonly ids: ReadonlySet<string>;
};

/**
 * Puts every external package the files import in an "Existing software"
 * subtree beside the source proposal (see `externalLayout`). Without a
 * `packageImports` port, or with no packages, the proposal is unchanged.
 */
export const withExternals = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  proposal: InventionProposedNode[],
): Promise<Result<ExternalPlan, AnalysisError>> => {
  const none = ok({ proposal, commands: [], ids: new Set<string>() });
  const read = await context.probe.packageImports?.(
    request.workspace,
    request.files,
    ADOPT_OPERATION,
  );
  if (read === undefined) return none;
  if (!read.ok) return read;
  const laid = externalLayout(proposal, read.value);
  return laid === null ? none : ok(laid);
};
