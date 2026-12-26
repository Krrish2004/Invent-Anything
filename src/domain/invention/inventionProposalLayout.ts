import {
  INVENTION_MAX_DEPTH,
  INVENTION_MAX_NODES,
  INVENTION_NODE_LOC_LIMIT,
} from "./inventionLedger.js";
import type { InventionProposedNode } from "./inventionResults.js";
import type { InventionSourceGroup } from "./inventionSourceTrie.js";
import { childIdsOf, depthOf } from "./inventionTreeShape.js";

type Budget = { reserved: number };

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");

const unique = (title: string, taken: readonly string[]): string => {
  const used = new Set(taken.map(norm));
  let out = title;
  for (let n = 2; used.has(norm(out)); n += 1) out = `${title} (${n})`;
  return out;
};

const descend = (group: InventionSourceGroup): InventionSourceGroup => {
  const only = group.children.length === 1 ? group.children[0] : undefined;
  return !group.file && only !== undefined ? descend(only) : group;
};

const cutPoint = (members: readonly InventionSourceGroup[]): number => {
  const total = members.reduce((sum, m) => sum + m.loc, 0);
  let best = 1;
  let bestGap = Infinity;
  let left = 0;
  for (let k = 1; k < members.length; k += 1) {
    left += members[k - 1]?.loc ?? 0;
    const gap = Math.abs(total - 2 * left);
    if (gap < bestGap) [best, bestGap] = [k, gap];
  }
  return best;
};

type Half = { group: InventionSourceGroup; title: string; base?: string };

const halves = (group: InventionSourceGroup, base: string): [Half, Half] => {
  const cut = cutPoint(group.children);
  const part = (members: readonly InventionSourceGroup[], n: number): Half => {
    const [only] = members;
    if (members.length === 1 && only !== undefined) {
      return { group: only, title: only.name };
    }
    const title = `${base} (part ${n})`;
    const loc = members.reduce((sum, m) => sum + m.loc, 0);
    return {
      group: {
        name: title,
        path: group.path,
        loc,
        file: false,
        children: members,
      },
      title,
      base: title,
    };
  };
  return [
    part(group.children.slice(0, cut), 1),
    part(group.children.slice(cut), 2),
  ];
};

const leaf = (
  id: string,
  title: string,
  g: InventionSourceGroup,
): InventionProposedNode => {
  const base = { node_id: id, title };
  if (!g.file)
    return { ...base, goal: `Rebuild ${g.path}.`, kind: "undecided" };
  return {
    ...base,
    goal: `Rebuild ${g.path} with the behavior observed in the source.`,
    kind: g.loc <= INVENTION_NODE_LOC_LIMIT ? "buildable" : "undecided",
    file: g.path,
    estimated_loc: Math.max(1, g.loc),
  };
};

type Slot = {
  group: InventionSourceGroup;
  title: string;
  base?: string;
  id: string;
};

const emit = (slot: Slot, budget: Budget): InventionProposedNode[] => {
  const { group, title, id } = slot;
  const g = descend(group);
  const base = g === group ? (slot.base ?? g.path) : g.path;
  const stop =
    g.file ||
    g.children.length < 2 ||
    depthOf(id) >= INVENTION_MAX_DEPTH ||
    budget.reserved + 2 > INVENTION_MAX_NODES;
  if (stop) return [leaf(id, title, g)];
  budget.reserved += 2;
  const [left, right] = halves(g, base);
  const leftTitle = unique(left.title, [title]);
  const rightTitle = unique(right.title, [title, leftTitle]);
  const [leftId, rightId] = childIdsOf(id);
  return [
    {
      node_id: id,
      title,
      goal: `Rebuild ${g.path}.`,
      kind: "split",
      glue: `Joins ${leftTitle} and ${rightTitle}.`,
    },
    ...emit({ ...left, title: leftTitle, id: leftId }, budget),
    ...emit({ ...right, title: rightTitle, id: rightId }, budget),
  ];
};

/** Lays a source group out as a pre-order binary proposal, ids from "1", balanced by lines. */
export const layoutProposal = (
  group: InventionSourceGroup,
  rootTitle: string,
): InventionProposedNode[] =>
  emit({ group, title: rootTitle, base: rootTitle, id: "1" }, { reserved: 1 });
