import { ownerOf } from "../../domain/invention/inventionImportAudit.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { DraftUpstream } from "../../domain/invention/inventionSourceDraft.js";

/** The other nodes whose files the given imports point into, one entry per node. */
export const upstreamOf = (
  ledger: InventionLedger,
  nodeId: string,
  imports: readonly string[],
): DraftUpstream[] => {
  const found = new Map<string, DraftUpstream>();
  for (const path of imports) {
    const owner = ownerOf(ledger, path);
    const node = owner === undefined ? undefined : ledger.nodes[owner.id];
    if (
      node !== undefined &&
      node.node_id !== nodeId &&
      !found.has(node.node_id)
    )
      found.set(node.node_id, {
        node_id: node.node_id,
        title: node.title,
        path,
      });
  }
  return [...found.values()];
};
