import { ok } from "../result.js";
import type { Result } from "../result.js";
import { admitBuild } from "./inventionBuildAdmission.js";
import { checkBuildFiles, sumBuildLoc } from "./inventionBuildFileRules.js";
import type {
  InventionBuild,
  InventionBuildFile,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { reviseLedger } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { upstreamStampsOf } from "./inventionStatus.js";

export { admitBuild, upstreamClosure } from "./inventionBuildAdmission.js";
export { checkBuildFiles } from "./inventionBuildFileRules.js";
export { undeclaredImports } from "./inventionImportAudit.js";

/** What a build attempt reported: its files, test run and verdict. */
export interface InventionBuildOutcome {
  readonly passed: boolean;
  readonly files: readonly InventionBuildFile[];
  readonly test_files: readonly InventionBuildFile[];
  readonly test_command: readonly string[];
  readonly exit_code: number | null;
  readonly duration_ms: number;
  readonly batched?: true;
  readonly interface_digest?: string;
  readonly reused_from?: string;
  readonly mounted_from?: {
    readonly workspace: string;
    readonly node_id: string;
  };
  readonly pin?: { readonly digest: string; readonly detail: string };
  readonly mutation?: {
    readonly mutants: number;
    readonly killed: number;
    readonly ignored?: number;
  };
}

const interfaceIdFor = (
  node: InventionNode,
  digest: string,
  buildId: number,
): number => {
  const previous = node.build;
  return previous?.passed === true && previous.interface_digest === digest
    ? (previous.interface_id ?? previous.build_id)
    : buildId;
};

/** Record a build outcome, passed or failed, at the next ledger revision. */
export const recordBuild = (
  ledger: InventionLedger,
  nodeId: string,
  outcome: InventionBuildOutcome,
): Result<InventionLedger, InventionViolation> => {
  const admitted = admitBuild(ledger, nodeId);
  if (!admitted.ok) return admitted;
  const checked = checkBuildFiles(ledger, nodeId, outcome.files);
  if (!checked.ok) return checked;
  const node = admitted.value;
  const buildId = ledger.revision + 1;
  const build: InventionBuild = {
    ...outcome,
    files: [...outcome.files],
    test_files: [...outcome.test_files],
    test_command: [...outcome.test_command],
    build_id: buildId,
    attempts: (node.build?.attempts ?? 0) + 1,
    loc: sumBuildLoc(outcome.files),
    upstream_build_ids: upstreamStampsOf(ledger, node),
    ...(outcome.interface_digest === undefined
      ? {}
      : {
          interface_id: interfaceIdFor(node, outcome.interface_digest, buildId),
        }),
  };
  return ok(reviseLedger(ledger, [{ ...node, build }]));
};
