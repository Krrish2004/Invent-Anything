import type { OrderedUnits } from "./inventionDependencyGraph.js";
import {
  INVENTION_MAX_DEPENDENCIES,
  INVENTION_MAX_DEPTH,
  INVENTION_MAX_LEAF_FILES,
  INVENTION_NODE_LOC_LIMIT,
} from "./inventionLedger.js";
import { compressDependencies } from "./inventionDependencyCompression.js";
import type { InventionProposedNode } from "./inventionResults.js";
import { childIdsOf, depthOf } from "./inventionTreeShape.js";

/** A proposed node that also names its files and the leaves it depends on. */
export type InventionDependencyNode = InventionProposedNode;

const GLUE = "no glue; both children's tests together";
const GOAL_PATHS = 3800;
const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");

const unique = (title: string, taken: readonly string[]): string => {
  const used = new Set(taken.map(norm));
  let out = title;
  for (let n = 2; used.has(norm(out)); n += 1) out = `${title} (${n})`;
  return out;
};

const titleOf = (paths: readonly string[], fallback: string): string => {
  const [only] = paths;
  if (paths.length === 1 && only !== undefined) {
    const base = only.slice(only.lastIndexOf("/") + 1);
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(0, dot) : base;
  }
  const dirs = paths.map((p) => p.split("/").slice(0, -1));
  let common = dirs[0] ?? [];
  for (const d of dirs) {
    let i = 0;
    while (i < common.length && common[i] === d[i]) i += 1;
    common = common.slice(0, i);
  }
  return common.length > 0 ? common.join("/") : fallback;
};

type Ctx = {
  ordered: OrderedUnits;
  name: string;
  limit: number;
  prefix: number[];
  leaves: { id: string; lo: number; hi: number }[];
};

const total = (ctx: Ctx, lo: number, hi: number): number =>
  (ctx.prefix[hi] as number) - (ctx.prefix[lo] as number);

/**
 * The cut with the fewest crossing edges among those that leave each side a
 * quarter to three quarters of the lines (the most balanced cut when none
 * does). When the depth budget is nearly spent it cuts at the median unit, so
 * every unit still reaches its own leaf above {@link INVENTION_MAX_DEPTH}.
 */
const cutPoint = (ctx: Ctx, id: string, lo: number, hi: number): number => {
  const room = INVENTION_MAX_DEPTH - depthOf(id);
  if (hi - lo > 2 ** Math.max(0, room - 1))
    return lo + Math.floor((hi - lo) / 2);
  const diff = Array.from({ length: hi - lo + 2 }, () => 0);
  for (const [from, to] of ctx.ordered.edges) {
    if (from >= hi || to < lo) continue;
    diff[to + 1 - lo] = (diff[to + 1 - lo] as number) + 1;
    diff[from + 1 - lo] = (diff[from + 1 - lo] as number) - 1;
  }
  const all = Math.max(1, total(ctx, lo, hi));
  let crossing = diff[0] as number;
  let [best, bestCost] = [-1, Infinity];
  let [fallback, fallbackGap] = [lo + 1, Infinity];
  for (let k = lo + 1; k < hi; k += 1) {
    crossing += diff[k - lo] as number;
    const left = total(ctx, lo, k);
    const gap = Math.abs(left - (all - left)) / all;
    if (gap < fallbackGap) [fallback, fallbackGap] = [k, gap];
    if (gap <= 0.5 && crossing + gap < bestCost)
      [best, bestCost] = [k, crossing + gap];
  }
  return best === -1 ? fallback : best;
};

/** Lists paths for a goal, naming only as many as fit in {@link GOAL_PATHS} characters. */
const listed = (paths: readonly string[]): string => {
  const shown: string[] = [];
  let size = 0;
  for (const path of paths) {
    if (size + path.length + 2 > GOAL_PATHS) break;
    shown.push(path);
    size += path.length + 2;
  }
  const rest = paths.length - shown.length;
  return rest === 0 ? shown.join(", ") : `${shown.join(", ")} and ${rest} more`;
};

const emit = (
  ctx: Ctx,
  slot: { id: string; title: string; lo: number; hi: number },
): InventionDependencyNode[] => {
  const { id, title, lo, hi } = slot;
  const paths = ctx.ordered.units.slice(lo, hi).flatMap((u) => u.paths);
  const loc = total(ctx, lo, hi);
  const crowded = paths.length > INVENTION_MAX_LEAF_FILES;
  if (
    hi - lo > 1 &&
    (loc > ctx.limit || crowded) &&
    depthOf(id) < INVENTION_MAX_DEPTH
  ) {
    const k = cutPoint(ctx, id, lo, hi);
    const side = (a: number, b: number): string =>
      titleOf(
        ctx.ordered.units.slice(a, b).flatMap((u) => u.paths),
        ctx.name,
      );
    const left = unique(side(lo, k), [title]);
    const right = unique(side(k, hi), [title, left]);
    const [leftId, rightId] = childIdsOf(id);
    return [
      {
        node_id: id,
        title,
        goal: `Rebuild ${title}.`,
        kind: "split",
        glue: GLUE,
      },
      ...emit(ctx, { id: leftId, title: left, lo, hi: k }),
      ...emit(ctx, { id: rightId, title: right, lo: k, hi }),
    ];
  }
  ctx.leaves.push({ id, lo, hi });
  // Spill rule: one existing unit may run to twice the limit; its estimate stays at the limit.
  const spills = hi - lo === 1 && loc <= 2 * ctx.limit;
  const buildable = (loc <= ctx.limit || spills) && !crowded;
  const [only] = paths;
  return [
    {
      node_id: id,
      title,
      goal: buildable
        ? `Rebuild ${listed(paths)}.`
        : `Split ${listed(paths)} (${loc} lines)`,
      kind: buildable ? "buildable" : "undecided",
      ...(paths.length === 1 && only !== undefined ? { file: only } : {}),
      files: paths,
      estimated_loc: Math.max(1, buildable ? Math.min(loc, ctx.limit) : loc),
      depends_on: [],
    },
  ];
};

const withDependencies = (
  ctx: Ctx,
  nodes: InventionDependencyNode[],
): InventionDependencyNode[] => {
  const owner = Array.from({ length: ctx.ordered.units.length }, () => "");
  for (const leaf of ctx.leaves)
    for (let u = leaf.lo; u < leaf.hi; u += 1) owner[u] = leaf.id;
  const needs = new Map<string, Map<string, number>>();
  for (const [from, to] of ctx.ordered.edges) {
    const [a, b] = [owner[from] as string, owner[to] as string];
    if (a === b) continue;
    const set = needs.get(a) ?? new Map<string, number>();
    set.set(b, Math.min(set.get(b) ?? to, to));
    needs.set(a, set);
  }
  return nodes.map((node) => {
    const set = needs.get(node.node_id);
    if (set === undefined) return node;
    const ids = [...set].sort((x, y) => x[1] - y[1]).map(([id]) => id);
    if (ids.length <= INVENTION_MAX_DEPENDENCIES || node.kind !== "buildable")
      return { ...node, depends_on: ids };
    const packed = compressDependencies(node.node_id, ids, nodes);
    if (packed.length <= INVENTION_MAX_DEPENDENCIES)
      return { ...node, depends_on: packed };
    return {
      ...node,
      kind: "undecided",
      goal: `Split ${listed(node.files ?? [])} (it depends on ${ids.length} nodes, over the ${INVENTION_MAX_DEPENDENCIES}-node limit)`,
      depends_on: ids,
    };
  });
};

/** Bisects dependency-ordered units into a pre-order proposal; every leaf's dependencies precede it. */
export const dependencyProposal = (
  ordered: OrderedUnits,
  name: string,
  limit: number = INVENTION_NODE_LOC_LIMIT,
): InventionDependencyNode[] => {
  const prefix = [0];
  for (const u of ordered.units)
    prefix.push((prefix[prefix.length - 1] as number) + u.loc);
  const ctx: Ctx = { ordered, name, limit, prefix, leaves: [] };
  if (ordered.units.length === 0)
    return [
      {
        node_id: "1",
        title: name,
        goal: "Nothing to rebuild.",
        kind: "undecided",
      },
    ];
  return withDependencies(
    ctx,
    emit(ctx, { id: "1", title: name, lo: 0, hi: ordered.units.length }),
  );
};

const whyUndecided = (n: InventionDependencyNode): string => {
  const deps = (n.depends_on ?? []).length;
  const files = (n.files ?? []).length;
  if (deps > INVENTION_MAX_DEPENDENCIES)
    return `depends on ${deps} nodes, over the ${INVENTION_MAX_DEPENDENCIES}-node limit`;
  if (files > INVENTION_MAX_LEAF_FILES)
    return `has ${files} files, over the ${INVENTION_MAX_LEAF_FILES}-file limit`;
  return `has ${n.estimated_loc ?? 0} lines, over twice the ${INVENTION_NODE_LOC_LIMIT}-line limit`;
};

/** One note per proposed leaf left undecided: too many lines, files or dependencies to build as it is. */
export const oversizedNotes = (
  nodes: readonly InventionDependencyNode[],
): string[] =>
  nodes
    .filter((n) => n.kind === "undecided" && n.files !== undefined)
    .map(
      (n) =>
        `${n.node_id} ${listed(n.files ?? [])} ${whyUndecided(n)}; split it, then extend the invention with the parts.`,
    );
