/** A directory or file in a source tree, with its summed line count. */
export type InventionSourceGroup = {
  readonly name: string;
  readonly path: string;
  readonly loc: number;
  readonly file: boolean;
  readonly children: readonly InventionSourceGroup[];
};

type Draft = { dirs: Map<string, Draft>; files: Map<string, number> };

const newDraft = (): Draft => ({ dirs: new Map(), files: new Map() });

const insert = (root: Draft, path: string, loc: number): void => {
  const segments = path.split("/").filter((s) => s !== "" && s !== ".");
  const fileName = segments.pop();
  if (fileName === undefined) return;
  let node = root;
  for (const segment of segments) {
    const next = node.dirs.get(segment) ?? newDraft();
    node.dirs.set(segment, next);
    node = next;
  }
  node.files.set(fileName, (node.files.get(fileName) ?? 0) + loc);
};

const byName = (a: InventionSourceGroup, b: InventionSourceGroup): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

const join = (parent: string, name: string): string =>
  parent === "." ? name : `${parent}/${name}`;

const build = (
  draft: Draft,
  name: string,
  path: string,
): InventionSourceGroup => {
  const dirs = [...draft.dirs].map(([n, d]) => build(d, n, join(path, n)));
  const files = [...draft.files].map(([n, loc]): InventionSourceGroup => ({
    name: n,
    path: join(path, n),
    loc,
    file: true,
    children: [],
  }));
  const children = [...dirs, ...files].sort(byName);
  const loc = children.reduce((sum, c) => sum + c.loc, 0);
  const only = children.length === 1 ? children[0] : undefined;
  if (path !== "." && only !== undefined && !only.file) {
    return { ...only, name: `${name}/${only.name}` };
  }
  return { name, path, loc, file: false, children };
};

/** Groups `{ path, loc }` entries with POSIX relative paths into a sorted directory tree rooted at ".". */
export const groupSourceEntries = (
  entries: readonly { path: string; loc: number }[],
): InventionSourceGroup => {
  const root = newDraft();
  for (const entry of entries) insert(root, entry.path, entry.loc);
  return build(root, ".", ".");
};
