import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  INVENTION_MAX_DEPENDENCIES,
  type InventionLedger,
} from "./inventionLedger.js";
import { findNode, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { isWithinSubtree, precedesInPostOrder } from "./inventionTreeShape.js";

/** Make an existing node depend on an earlier one, keeping its build; a repeat or a descendant changes nothing. */
export const addDependency = (
  ledger: InventionLedger,
  nodeId: string,
  on: string,
): Result<InventionLedger, InventionViolation> => {
  const found = findNode(ledger, nodeId);
  if (!found.ok) return found;
  const target = findNode(ledger, on);
  if (!target.ok) return target;
  const node = found.value;
  const decision = node.decision;
  if (decision?.kind !== "buildable" && decision?.kind !== "split")
    return violation(
      "invalid_dependency",
      nodeId,
      `Node ${nodeId} has no dependency list; only buildable and split nodes depend on others.`,
    );
  const current = decision.depends_on ?? [];
  if (current.includes(on) || isWithinSubtree(nodeId, on)) return ok(ledger);
  if (!precedesInPostOrder(on, nodeId))
    return violation(
      "invalid_dependency",
      nodeId,
      `Node ${on} is not built before ${nodeId}, so ${nodeId} cannot depend on it.`,
    );
  if (current.length >= INVENTION_MAX_DEPENDENCIES)
    return violation(
      "invalid_dependency",
      nodeId,
      `Node ${nodeId} already depends on ${INVENTION_MAX_DEPENDENCIES} nodes; regroup it before adding ${on}.`,
    );
  return ok({
    ...ledger,
    revision: ledger.revision + 1,
    nodes: {
      ...ledger.nodes,
      [nodeId]: {
        ...node,
        decision: { ...decision, depends_on: [...current, on] },
      },
    },
  });
};
