/** Id of the parent node, or null for the root. */
export const parentIdOf = (id: string): string | null => {
  const cut = id.lastIndexOf(".");
  return cut < 0 ? null : id.slice(0, cut);
};

/** Ids of the two children of a node, `.1` first. */
export const childIdsOf = (id: string): readonly [string, string] => [
  `${id}.1`,
  `${id}.2`,
];

/** Number of edges between the node and the root. */
export const depthOf = (id: string): number => id.split(".").length - 1;

/** True when `id` equals `rootId` or lies below it; compares whole segments. */
export const isWithinSubtree = (rootId: string, id: string): boolean =>
  id === rootId || id.startsWith(`${rootId}.`);

/** True when `a` is visited strictly before `b` in post-order. */
export const precedesInPostOrder = (a: string, b: string): boolean => {
  if (a === b || isWithinSubtree(a, b)) return false;
  if (isWithinSubtree(b, a)) return true;
  const left = a.split(".");
  const right = b.split(".");
  const at = left.findIndex((segment, index) => segment !== right[index]);
  return Number(left[at]) < Number(right[at]);
};

const walk = (
  nodes: Readonly<Record<string, unknown>>,
  id: string,
  parentFirst: boolean,
): string[] => {
  if (!Object.hasOwn(nodes, id)) return [];
  const below = childIdsOf(id).flatMap((child) =>
    walk(nodes, child, parentFirst),
  );
  return parentFirst ? [id, ...below] : [...below, id];
};

/** Ids present in `nodes` at or below `rootId`, parent before children. */
export const preOrder = (
  nodes: Readonly<Record<string, unknown>>,
  rootId = "1",
): string[] => walk(nodes, rootId, true);

/** Ids present in `nodes` at or below `rootId`, children before parent. */
export const postOrder = (
  nodes: Readonly<Record<string, unknown>>,
  rootId = "1",
): string[] => walk(nodes, rootId, false);
