import type { DefectGroup } from "../../domain/invention/inventionDefects.js";
import type { DefectContext } from "./InventionDefects.js";
import { openDefectGroups, settleDefects } from "./InventionDefects.js";

const OPERATION = "repair_invention";

/** One node the defect list asks to repair: the group's owner as the one suspect when it has one, else none so that IA ranks, and the ids of its cases. */
interface DefectNode {
  readonly node_id: string;
  readonly suspects: readonly string[];
  readonly ids: readonly string[];
}

/** Groups of one node merged: its owners as suspects, each once in group order, and every case id once. */
const merged = (groups: readonly DefectGroup[]): DefectNode[] => {
  const byNode = new Map<string, { suspects: string[]; ids: string[] }>();
  for (const group of groups) {
    const { node_id, owner } = group;
    if (node_id === undefined) continue;
    const entry = byNode.get(node_id) ?? { suspects: [], ids: [] };
    if (owner !== undefined && !entry.suspects.includes(owner))
      entry.suspects.push(owner);
    for (const row of group.cases)
      if (!entry.ids.includes(row.id)) entry.ids.push(row.id);
    byNode.set(node_id, entry);
  }
  return [...byNode].map(([node_id, { suspects, ids }]) => ({
    node_id,
    suspects,
    ids,
  }));
};

/** The nodes of the open defect groups that name one, each once: a group without a node is skipped, groups of one node are merged, and a group without an owner leaves the suspects to the ranking. Empty for a store that keeps no defect list. */
export const defectNodes = async (
  context: DefectContext,
  workspace: string,
): Promise<DefectNode[]> =>
  merged(await openDefectGroups(context, workspace, OPERATION));

/** Mark the cases of a repaired node as repaired, with the note `repaired through node <id>`; the next suite run closes or reopens each case. It never fails: a settle that could not be kept leaves the defect open for the next call. */
export const settleRepaired = async (
  context: DefectContext,
  workspace: string,
  entry: { readonly node_id: string; readonly ids: readonly string[] },
): Promise<void> => {
  await settleDefects(context, {
    workspace,
    ids: entry.ids,
    state: "repaired",
    note: `repaired through node ${entry.node_id}`,
  });
};
