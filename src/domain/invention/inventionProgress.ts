import type { InventionResult } from "./inventionResults.js";
import { INVENTION_ROOT_ID } from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { buildFrontier } from "./inventionNextAction.js";
import {
  decompositionClosed,
  type InventionNodeStatus,
} from "./inventionStatus.js";
import { estimateRatio } from "./inventionSizeAdvice.js";
import { childIdsOf, depthOf } from "./inventionTreeShape.js";

type Statuses = ReadonlyMap<string, InventionNodeStatus>;

const hasChildren = (ledger: InventionLedger, id: string): boolean =>
  childIdsOf(id).some((child) => Object.hasOwn(ledger.nodes, child));

const countWithStatus = (statuses: Statuses, wanted: InventionNodeStatus) =>
  [...statuses.values()].filter((status) => status === wanted).length;

/** The invention's phase: decomposing, complete, blocked or building. */
export const inventionPhase = (
  ledger: InventionLedger,
  statuses: Statuses,
): InventionResult["phase"] => {
  if (!decompositionClosed(statuses)) return "decomposing";
  if (statuses.get(INVENTION_ROOT_ID) === "complete") return "complete";
  return buildFrontier(ledger, statuses).length === 0 ? "blocked" : "building";
};

/** Node, status and line counters for the whole ledger. */
export const inventionProgress = (
  ledger: InventionLedger,
  statuses: Statuses,
): InventionResult["progress"] => {
  const nodes = Object.values(ledger.nodes);
  let estimatedLoc = 0;
  let builtLoc = 0;
  for (const node of nodes) {
    if (node.decision?.kind === "buildable")
      estimatedLoc += node.decision.estimated_loc;
    if (statuses.get(node.node_id) === "complete")
      builtLoc += node.build?.loc ?? 0;
  }
  const stale = countWithStatus(statuses, "stale");
  return {
    nodes: nodes.length,
    leaves: nodes.filter((node) => !hasChildren(ledger, node.node_id)).length,
    max_depth: Math.max(0, ...nodes.map((node) => depthOf(node.node_id))),
    needs_knowledge: countWithStatus(statuses, "needs_knowledge"),
    needs_decision: countWithStatus(statuses, "needs_decision"),
    needs_resolution: countWithStatus(statuses, "needs_resolution"),
    blocked: countWithStatus(statuses, "blocked"),
    waiting: countWithStatus(statuses, "waiting"),
    ready_to_build: countWithStatus(statuses, "ready_to_build"),
    ...(stale > 0 && { stale }),
    complete: countWithStatus(statuses, "complete"),
    estimated_loc: estimatedLoc,
    built_loc: builtLoc,
    estimate_ratio: estimateRatio(ledger, statuses),
  };
};
