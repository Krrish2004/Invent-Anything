import { isLeafTestFile } from "../../domain/invention/inventionTestOnlyLeaf.js";
import { splitTestData } from "../../domain/invention/inventionTestData.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { Result } from "../../domain/result.js";
import { messageOf as message } from "./InventionDispatchRun.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type {
  Builder,
  DispatchTarget,
  LeafOutcome,
} from "./InventionDispatchTypes.js";
import { claimInWorkspace } from "./InventionClaimWorkflow.js";

export const plannedFiles = (
  ledger: InventionLedger,
  nodeId: string,
): string[] => {
  const node = ledger.nodes[nodeId];
  return node?.decision?.kind === "buildable"
    ? [...(node.decision.files ?? [])]
    : [];
};

/**
 * Record boot inputs and mixed leaves' test data with tests. A leaf with only
 * tests and data keeps the data as source so it can still submit a build.
 */
export const splitPlanned = (
  planned: readonly string[],
  resolved: readonly string[] = [],
): { readonly sources: string[]; readonly tests: string[] } => {
  const { sources, data } = splitTestData(
    planned.filter((file) => !isLeafTestFile(file)),
  );
  return {
    sources,
    tests: [
      ...new Set([...planned.filter(isLeafTestFile), ...resolved, ...data]),
    ],
  };
};

export const refused = (node_id: string, reason: string): LeafOutcome => ({
  node_id,
  attempts: 0,
  passed: false,
  reason,
});

export const failureOf = (
  submitted: Result<InventionResult, AnalysisError>,
): string | null => {
  if (!submitted.ok) return `Build refused: ${message(submitted.error)}`;
  const { build } = submitted.value;
  if (build?.passed === true) return null;
  return `Build failed its tests:\n${build?.output_tail ?? ""}`.trimEnd();
};

export const claimTtl = (builder: Builder, submitTimeoutMs: number): number =>
  Math.min(
    86_400_000,
    Math.max(60_000, builder.attempts * (builder.timeout_ms + submitTimeoutMs)),
  );

export const release = async (
  context: InventionServiceContext,
  target: DispatchTarget,
): Promise<void> => {
  await claimInWorkspace(context, {
    workspace: target.workspace,
    agent: target.agent,
    node_id: target.node_id,
    release: true,
    ttl_ms: 60_000,
  });
};

/** Add the removed files to the last attempt's log, so the log says what IA cleaned up. */
export const noteRemoval = async (
  context: InventionServiceContext,
  at: { readonly workspace: string; readonly node_id: string },
  what: {
    readonly text: string | undefined;
    readonly removed: readonly string[];
    readonly unattributed?: readonly string[];
    readonly attempt: number;
  },
): Promise<void> => {
  const list = (paths: readonly string[]) =>
    paths.map((path) => `- ${path}`).join("\n");
  const unattributed = what.unattributed ?? [];
  const note = [
    what.removed.length > 0 &&
      `IA removed files the failed attempts created that no node owns:\n${list(what.removed)}`,
    unattributed.length > 0 &&
      `IA left new files it could not attribute to this leaf (unattributed):\n${list(unattributed)}`,
  ]
    .filter((part) => part !== false)
    .join("\n\n");
  await context.store.writeBuildLog?.(
    at.workspace,
    {
      nodeId: at.node_id,
      attempt: what.attempt,
      text: what.text === undefined ? note : `${what.text}\n\n${note}`,
    },
    "dispatch_invention",
  );
};
