/** Files that import each other cyclically, collapsed into one unit. */
export type DependencyUnit = { paths: string[]; loc: number };
/** Units in dependencies-first order; edge `[i, j]` means unit `i` imports unit `j`, `j < i`. */
export type OrderedUnits = {
  units: DependencyUnit[];
  edges: [from: number, to: number][];
};

type Frame = { v: number; next: number };

const stronglyConnected = (adj: readonly (readonly number[])[]): number[] => {
  const n = adj.length;
  const index = Array.from({ length: n }, () => -1);
  const low = Array.from({ length: n }, () => 0);
  const comp = Array.from({ length: n }, () => -1);
  const stack: number[] = [];
  let counter = 0;
  let comps = 0;
  for (let root = 0; root < n; root += 1) {
    if (index[root] !== -1) continue;
    const frames: Frame[] = [{ v: root, next: 0 }];
    index[root] = low[root] = counter++;
    stack.push(root);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1] as Frame;
      const { v } = frame;
      const w = adj[v]?.[frame.next];
      if (w !== undefined) {
        frame.next += 1;
        if (index[w] === -1) {
          index[w] = low[w] = counter++;
          stack.push(w);
          frames.push({ v: w, next: 0 });
        } else if (comp[w] === -1) {
          low[v] = Math.min(low[v] as number, index[w] as number);
        }
        continue;
      }
      frames.pop();
      const parent = frames[frames.length - 1];
      if (parent !== undefined)
        low[parent.v] = Math.min(low[parent.v] as number, low[v] as number);
      if (low[v] !== index[v]) continue;
      let member: number | undefined;
      do {
        member = stack.pop() as number;
        comp[member] = comps;
      } while (member !== v);
      comps += 1;
    }
  }
  return comp;
};

const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Collapses import cycles and orders the resulting units dependencies-first. */
export const orderUnits = (
  files: readonly { path: string; loc: number }[],
  imports: ReadonlyMap<string, readonly string[]>,
): OrderedUnits => {
  const locOf = new Map<string, number>();
  for (const file of files)
    if (!locOf.has(file.path)) locOf.set(file.path, file.loc);
  const paths = [...locOf.keys()].sort(byPath);
  const at = new Map(paths.map((p, i) => [p, i]));
  const adj = paths.map((p) => {
    const targets = new Set<number>();
    for (const target of imports.get(p) ?? []) {
      const i = at.get(target);
      if (i !== undefined) targets.add(i);
    }
    return [...targets].sort((a, b) => a - b);
  });
  const comp = stronglyConnected(adj);
  const count = Math.max(-1, ...comp) + 1;
  const members: string[][] = Array.from({ length: count }, () => []);
  paths.forEach((p, i) => members[comp[i] as number]?.push(p));
  const deps: Set<number>[] = Array.from({ length: count }, () => new Set());
  const dependents: number[][] = Array.from({ length: count }, () => []);
  adj.forEach((targets, i) => {
    for (const t of targets) {
      const [a, b] = [comp[i] as number, comp[t] as number];
      if (a !== b && !deps[a]?.has(b)) {
        deps[a]?.add(b);
        dependents[b]?.push(a);
      }
    }
  });
  const first = (c: number): string => members[c]?.[0] ?? "";
  const waiting = deps.map((d) => d.size);
  const ready = waiting.flatMap((w, c) => (w === 0 ? [c] : []));
  ready.sort((a, b) => byPath(first(b), first(a)));
  const enqueue = (c: number): void => {
    let [lo, hi] = [0, ready.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (byPath(first(ready[mid] as number), first(c)) > 0) lo = mid + 1;
      else hi = mid;
    }
    ready.splice(lo, 0, c);
  };
  const rank = Array.from({ length: count }, () => -1);
  const order: number[] = [];
  while (ready.length > 0) {
    const c = ready.pop() as number;
    rank[c] = order.length;
    order.push(c);
    for (const d of dependents[c] ?? []) {
      waiting[d] = (waiting[d] as number) - 1;
      if (waiting[d] === 0) enqueue(d);
    }
  }
  const units = order.map((c): DependencyUnit => {
    const ps = members[c] as string[];
    return { paths: ps, loc: ps.reduce((s, p) => s + (locOf.get(p) ?? 0), 0) };
  });
  const edges = order
    .flatMap((c) =>
      [...(deps[c] ?? [])].map((t): [number, number] => [
        rank[c] as number,
        rank[t] as number,
      ]),
    )
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { units, edges };
};
