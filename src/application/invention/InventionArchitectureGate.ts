import { isDeepStrictEqual } from "node:util";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { architectureReadiness } from "../../domain/invention/inventionArchitecture.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  loadInventionLedger,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

export type ArchitectureDesign = Pick<
  InventionNode,
  "node_id" | "title" | "goal" | "decision" | "knowledge"
>;

export const architectureDesignOf = (
  ledger: InventionLedger,
  nodeId: string,
): ArchitectureDesign | undefined =>
  ledger.architecture_first === true && Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : undefined;

const refused = (operation: string, userMessage: string) =>
  err(
    new AnalysisInputError(operation, {
      userMessage,
      conformsToInputContract: true,
    }),
  );

/** Keep the opt-in build gate at the application boundary so event replay stays deterministic. */
export const architectureBuildGate = (
  ledger: InventionLedger,
  operation: string,
  expected?: ArchitectureDesign,
): Result<null, AnalysisInputError> => {
  if (ledger.architecture_first === true) {
    const { ready, next } = architectureReadiness(ledger);
    if (!ready)
      return refused(
        operation,
        `The architecture must be ready before building. Use inspect_invention with view "architecture". Next action for node ${next.node_id} is ${next.action}. ${next.reason}`,
      );
  }
  if (expected === undefined) return ok(null);
  const actual = architectureDesignOf(ledger, expected.node_id);
  if (actual !== undefined && sameDesign(actual, expected)) return ok(null);
  return refused(
    operation,
    `The design for node ${expected.node_id} changed. Use inspect_invention with view "architecture" and build from the current design.`,
  );
};

/** Compare the design the attempt used without depending on builds of unrelated nodes. */
const sameDesign = (actual: ArchitectureDesign, expected: ArchitectureDesign) =>
  actual.title === expected.title &&
  actual.goal === expected.goal &&
  isDeepStrictEqual(actual.decision, expected.decision) &&
  isDeepStrictEqual(actual.knowledge, expected.knowledge);

export const readyToBuild = async (
  store: InventionLedgerStore,
  workspace: string,
  ledger: InventionLedger,
  operation: string,
  expected?: ArchitectureDesign,
) => {
  const architecture = architectureBuildGate(ledger, operation, expected);
  if (!architecture.ok || !ledger.architecture_first || !store.missingTools)
    return architecture;
  try {
    const ids = await store.missingTools(workspace);
    return ids.length === 0
      ? architecture
      : refused(
          operation,
          "Publish these tools with tool_creator before building: " +
            ids.join(", "),
        );
  } catch (cause) {
    return refused(
      operation,
      "Cannot validate tool prerequisites. " +
        (cause instanceof Error ? cause.message : "Check the local registry."),
    );
  }
};
export const workspaceArchitectureBuildGate = async (
  store: InventionLedgerStore,
  workspace: string,
  operation: string,
  expected?: ArchitectureDesign,
) => {
  const loaded = await loadInventionLedger(store, workspace, operation);
  return loaded.ok
    ? readyToBuild(store, workspace, loaded.value, operation, expected)
    : loaded;
};

/** Non-architecture-first attempts have no captured design and do not reread the ledger. */
export const attemptArchitectureBuildGate = async (
  store: InventionLedgerStore,
  workspace: string,
  operation: string,
  expected: ArchitectureDesign | undefined,
) =>
  expected === undefined
    ? ok(null)
    : workspaceArchitectureBuildGate(store, workspace, operation, expected);
