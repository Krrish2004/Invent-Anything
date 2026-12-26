import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";

/** Reads another workspace's ledger; null when it has none. */
export type ReadLedger = (
  workspace: string,
  operation: string,
) => Promise<Result<InventionLedger | null, AnalysisError>>;

/** Probe ports that look into another workspace: a mounted invention's ledger and the folder of a nested invention. */
export interface InventionLinkedLedgerPorts {
  /** The ledger of another workspace, read with no side effect (staged files there are left as they are); null when that workspace has no ledger. */
  readonly readLinkedLedger?: ReadLedger;
  /** The real absolute folder of the nested invention at `path` inside the workspace; null when it does not exist and `create` is not set. A path that leaves the workspace is refused. */
  readonly nestedWorkspace?: (
    workspace: string,
    path: string,
    operation: string,
    create?: boolean,
  ) => Promise<Result<string | null, AnalysisError>>;
}

/** The probe seen with its linked-ledger ports, which a probe may lack; the same object is returned. */
export const linkedPorts = (
  probe: InventionBuildProbe,
): InventionBuildProbe & InventionLinkedLedgerPorts =>
  probe as InventionBuildProbe & InventionLinkedLedgerPorts;
