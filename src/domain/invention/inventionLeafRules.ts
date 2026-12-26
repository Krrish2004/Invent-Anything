import { ok } from "../result.js";
import type { Result } from "../result.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { reviseLedger, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { isWithinSubtree } from "./inventionTreeShape.js";
import { dependencyViolation } from "./inventionSplitRule.js";

type Outcome = Result<InventionLedger, InventionViolation>;

const isBelow = (rootId: string, id: string): boolean =>
  id !== rootId && isWithinSubtree(rootId, id);

/** Apply rule 2: clear a decided node's decision and build and remove its subtree. */
export const reopenNode = (
  ledger: InventionLedger,
  node: InventionNode,
): Outcome => {
  const id = node.node_id;
  if (node.decision === null) {
    return violation(
      "not_decided",
      id,
      `Node ${id} has no decision to reopen. Record a decision instead.`,
    );
  }
  const below = Object.keys(ledger.nodes).filter((other) => isBelow(id, other));
  const dependent = Object.values(ledger.nodes).find(
    (other) =>
      !below.includes(other.node_id) &&
      (other.decision?.kind === "buildable" ||
        other.decision?.kind === "split") &&
      (other.decision.depends_on ?? []).some((dep) => isBelow(id, dep)),
  );
  if (dependent !== undefined) {
    return violation(
      "dependents_exist",
      id,
      `Cannot reopen ${id}: node ${dependent.node_id} depends on a node below it. Reopen ${dependent.node_id} or change its dependencies first.`,
    );
  }
  return ok(
    reviseLedger(ledger, [{ ...node, decision: null, build: null }], below),
  );
};

/** Apply rule 5: store a buildable decision whose dependencies are all built earlier. */
export const buildableNode = (
  ledger: InventionLedger,
  node: InventionNode,
  decision: Extract<InventionDecision, { kind: "buildable" }>,
): Outcome => {
  if (decision.existing !== undefined && decision.files !== undefined) {
    return violation(
      "not_buildable",
      node.node_id,
      `Node ${node.node_id} is an existing leaf with no files of its own; it is pinned, not built. Drop files or drop existing.`,
    );
  }
  // A leaf naming another leaf's file is refused where new decisions arrive (newDecisionGuard),
  // not here: event replay and adoption run this rule too, and must keep accepting old decisions.
  const checked = dependencyViolation(
    ledger,
    node.node_id,
    decision.depends_on,
  );
  return checked.ok
    ? ok(reviseLedger(ledger, [{ ...node, decision }]))
    : checked;
};
