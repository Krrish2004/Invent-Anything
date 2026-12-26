import { ownerOf } from "./inventionImportAudit.js";
import type { InventionLedger } from "./inventionLedger.js";
import { parentIdOf, postOrder } from "./inventionTreeShape.js";

export type InventionImpact = {
  readonly changed: string[];
  readonly rebuild: string[];
  readonly rebuild_if_interface_changes: string[];
};

const dependsOn = (ledger: InventionLedger, id: string): readonly string[] => {
  const decision = ledger.nodes[id]?.decision;
  return decision?.kind === "split" || decision?.kind === "buildable"
    ? (decision.depends_on ?? [])
    : [];
};

const testedAncestors = (
  ledger: InventionLedger,
  seeds: readonly string[],
): Set<string> => {
  const found = new Set<string>();
  for (const seed of seeds) {
    for (let id = parentIdOf(seed); id !== null; id = parentIdOf(id)) {
      const decision = ledger.nodes[id]?.decision;
      if (decision?.kind === "split" && decision.integration !== "none")
        found.add(id);
    }
  }
  return found;
};

const dependentsOf = (
  ledger: InventionLedger,
  seeds: ReadonlySet<string>,
): Set<string> => {
  const reached = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of Object.keys(ledger.nodes)) {
      if (seeds.has(id) || reached.has(id)) continue;
      if (
        dependsOn(ledger, id).some((dep) => seeds.has(dep) || reached.has(dep))
      ) {
        reached.add(id);
        grew = true;
      }
    }
  }
  return reached;
};

/** Nodes to revisit after files changed, each list in post-order. */
export const impactOf = (
  ledger: InventionLedger,
  changedFiles: readonly string[],
): InventionImpact => {
  const order = postOrder(ledger.nodes);
  const sorted = (ids: ReadonlySet<string>): string[] =>
    order.filter((id) => ids.has(id));
  const changed = new Set<string>();
  for (const file of changedFiles) {
    const owner = ownerOf(ledger, file);
    if (owner !== undefined) changed.add(owner.id);
  }
  const rebuild = testedAncestors(ledger, [...changed]);
  for (const id of changed) rebuild.delete(id);
  const counted = new Set([...changed, ...rebuild]);
  return {
    changed: sorted(changed),
    rebuild: sorted(rebuild),
    rebuild_if_interface_changes: sorted(dependentsOf(ledger, counted)),
  };
};
