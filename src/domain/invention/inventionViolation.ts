import { err } from "../result.js";
import type { Result } from "../result.js";

/** Every rule a refused invention operation can name. */
export type InventionRule =
  | "unknown_node"
  | "knowledge_required"
  | "already_decided"
  | "not_decided"
  | "binary_split"
  | "trivial_split"
  | "depth_limit"
  | "node_limit"
  | "invalid_dependency"
  | "dependents_exist"
  | "decomposition_open"
  | "not_buildable"
  | "upstream_incomplete"
  | "files_required"
  | "no_source_files"
  | "loc_limit"
  | "file_owned_elsewhere"
  | "upstream_changed"
  | "undeclared_dependency"
  | "unsafe_test_command"
  | "tests_not_red"
  | "stale_revision"
  | "not_regroupable"
  | "proposal_needs_fresh_invention"
  | "tree_order"
  | "not_swappable"
  | "claimed_elsewhere"
  | "nothing_to_claim"
  | "tests_weak"
  | "not_insertable"
  | "catalog_drift"
  | "mount_drift"
  | "existing_missing";

/** One refused operation: the broken rule, the node concerned and a reason. */
export interface InventionViolation {
  readonly rule: InventionRule;
  readonly node_id: string;
  readonly message: string;
}

/** A failed result carrying one violation. */
export const violation = (
  rule: InventionRule,
  nodeId: string,
  message: string,
): Result<never, InventionViolation> => err({ rule, node_id: nodeId, message });
