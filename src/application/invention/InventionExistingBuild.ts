import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { admitBuild } from "../../domain/invention/inventionBuild.js";
import { existingBuildOutcome } from "../../domain/invention/inventionExisting.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { InventionExistingSource } from "../../domain/invention/inventionExistingSource.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import { err, ok } from "../../domain/result.js";
import type { Result } from "../../domain/result.js";
import type { InventionExistingPorts } from "./InventionExistingPorts.js";
import type { InventionBuildVerification } from "./InventionBuildVerdict.js";

const OPERATION = "submit_invention_build";

/** The existing software a buildable node's decision names, if any. */
export const existingSourceOfNode = (
  node: InventionNode | undefined,
): InventionExistingSource | undefined =>
  node?.decision?.kind === "buildable"
    ? node.decision.existing?.source
    : undefined;

/** The existing software node `nodeId` names in the ledger, if any. */
export const existingSourceOf = (
  ledger: InventionLedger,
  nodeId: string,
): InventionExistingSource | undefined =>
  Object.hasOwn(ledger.nodes, nodeId)
    ? existingSourceOfNode(ledger.nodes[nodeId])
    : undefined;

const refuse = (userMessage: string) =>
  err(new AnalysisInputError(OPERATION, { userMessage }));

/** Whether the recorded pin of an existing node no longer matches the workspace (a lost pin counts as changed). */
export const pinChanged = async (
  probe: Pick<InventionExistingPorts, "pinOf">,
  workspace: string,
  node: InventionNode,
): Promise<boolean> => {
  const source = existingSourceOfNode(node);
  if (probe.pinOf === undefined || source === undefined || node.build == null)
    return false;
  const found = await probe.pinOf(workspace, source, OPERATION);
  return (
    !found.ok ||
    found.value === null ||
    !("digest" in found.value) ||
    found.value.digest !== node.build.pin?.digest
  );
};

/** Verify an existing leaf: no files, no tests; the build passes when the workspace pins the software. */
export const verifyExistingBuild = async (
  probe: Pick<InventionExistingPorts, "pinOf">,
  ledger: InventionLedger,
  request: SubmitInventionBuildInput,
  source: InventionExistingSource,
): Promise<
  Result<InventionBuildVerification, AnalysisError | InventionViolation>
> => {
  const { workspace, node_id: nodeId } = request;
  const admitted = admitBuild(ledger, nodeId);
  if (!admitted.ok) return admitted;
  if (
    request.files.length > 0 ||
    request.test_files.length > 0 ||
    request.edited_files.length > 0
  )
    return refuse(
      `Node ${nodeId} uses existing software, so it is submitted with files [], test_files [] and edited_files []; IA pins it, it does not build or test it.`,
    );
  if (probe.pinOf === undefined)
    return refuse(
      "This IA server cannot pin existing software; it has no pin adapter.",
    );
  const started = performance.now();
  const found = await probe.pinOf(workspace, source, OPERATION);
  if (!found.ok) return found;
  const outcome = existingBuildOutcome(
    source,
    found.value,
    Math.round(performance.now() - started),
    nodeId,
  );
  if (!outcome.ok) return outcome;
  const { pin } = outcome.value;
  return ok({
    outcome: outcome.value,
    report: {
      exit_code: 0,
      duration_ms: outcome.value.duration_ms,
      timed_out: false,
      output_tail: pin?.detail ?? "",
      passed: true,
      loc: 0,
    },
  });
};
