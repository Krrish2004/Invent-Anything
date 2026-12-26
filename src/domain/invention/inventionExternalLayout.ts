import { compareUnicodeCodePoints } from "../unicodeCodePointOrder.js";
import { compressDependencies } from "./inventionDependencyCompression.js";
import { INVENTION_MAX_DEPENDENCIES } from "./inventionLedger.js";
import type { InventionCommand } from "./inventionMethod.js";
import type { InventionProposedNode } from "./inventionResults.js";

/** An external package some source file imports, with its declared version. */
export type ExternalPackage = {
  readonly ecosystem:
    | "npm"
    | "pypi"
    | "crates"
    | "go"
    | "maven"
    | "apt"
    | "dnf";
  readonly name: string;
  readonly version: string;
};

/** The existing-software subtree and the commands that decide its leaves. */
export type ExternalLayout = {
  readonly proposal: InventionProposedNode[];
  /** Knowledge and a `buildable` decision with `existing` for each package leaf. */
  readonly commands: InventionCommand[];
  readonly ids: ReadonlySet<string>;
};

const GLUE = "no glue; both children's tests together";
const EXISTING_ID = "1.1";
const SOURCE_ID = "1.2";
const LOCKFILES: Record<ExternalPackage["ecosystem"], string> = {
  npm: "package-lock.json",
  pypi: "poetry.lock",
  crates: "Cargo.lock",
  go: "go.sum",
  maven: "pom.xml",
  apt: "dpkg",
  dnf: "rpm",
};

const keyOf = (p: ExternalPackage): string =>
  `${p.ecosystem}\u0000${p.name}\u0000${p.version}`;

/** Unique packages, sorted by name then ecosystem then version. */
export const uniquePackages = (
  imports: ReadonlyMap<string, readonly ExternalPackage[]>,
): ExternalPackage[] => {
  const byKey = new Map<string, ExternalPackage>();
  for (const list of imports.values())
    for (const one of list) byKey.set(keyOf(one), one);
  return [...byKey.values()].sort(
    (a, b) =>
      compareUnicodeCodePoints(a.name, b.name) ||
      compareUnicodeCodePoints(a.ecosystem, b.ecosystem) ||
      compareUnicodeCodePoints(a.version, b.version),
  );
};

/** Maps an id of a source proposal rooted at `1` to its place under `1.2`. */
export const reRootId = (id: string): string => `${SOURCE_ID}${id.slice(1)}`;

const unique = (title: string, used: Set<string>): string => {
  let out = title;
  for (let n = 2; used.has(out.toLowerCase()); n += 1) out = `${title} (${n})`;
  used.add(out.toLowerCase());
  return out;
};

type Tree = { nodes: InventionProposedNode[]; ids: Map<string, string> };

const leafNode = (id: string, title: string, p: ExternalPackage) => ({
  node_id: id,
  title,
  goal: `Use the existing ${p.ecosystem} package ${p.name} ${p.version}.`,
  kind: "buildable" as const,
  estimated_loc: 1,
  depends_on: [],
});

const emit = (
  tree: Tree,
  slot: { id: string; lo: number; hi: number },
  all: readonly ExternalPackage[],
  used: Set<string>,
): void => {
  const { id, lo, hi } = slot;
  const first = all[lo] as ExternalPackage;
  if (hi - lo === 1) {
    tree.nodes.push(leafNode(id, unique(first.name, used), first));
    tree.ids.set(keyOf(first), id);
    return;
  }
  const cut = lo + Math.floor((hi - lo) / 2);
  const last = all[hi - 1] as ExternalPackage;
  tree.nodes.push({
    node_id: id,
    title:
      id === EXISTING_ID
        ? "Existing software"
        : unique(`${first.name} to ${last.name}`, used),
    goal: `Existing packages ${first.name} to ${last.name}, pinned.`,
    kind: "split",
    glue: GLUE,
  });
  emit(tree, { id: `${id}.1`, lo, hi: cut }, all, used);
  emit(tree, { id: `${id}.2`, lo: cut, hi }, all, used);
};

const decisionCommands = (
  p: ExternalPackage,
  nodeId: string,
  uses: number,
): InventionCommand[] => [
  {
    kind: "record_knowledge",
    node_id: nodeId,
    knowledge: {
      what_it_is: `${p.ecosystem} package ${p.name} ${p.version}`,
      what_it_does: `Used by ${uses} files`,
      sources: [{ basis: "observed", reference: LOCKFILES[p.ecosystem] }],
    },
  },
  {
    kind: "decide",
    node_id: nodeId,
    decision: {
      kind: "buildable",
      interface: `${p.name} as imported`,
      approach: "Use the existing package; pinned, not rebuilt.",
      test_plan: "Pinned by the lockfile; no tests.",
      estimated_loc: 1,
      depends_on: [],
      existing: {
        source: {
          kind: "package",
          ecosystem: p.ecosystem,
          name: p.name,
          version: p.version,
        },
      },
    },
  },
];

const sourceNodes = (
  source: readonly InventionProposedNode[],
  rootTitle: string,
): InventionProposedNode[] =>
  source.map((node) => ({
    ...node,
    node_id: reRootId(node.node_id),
    ...(node.node_id === "1" ? { title: rootTitle } : {}),
    ...(node.depends_on === undefined
      ? {}
      : { depends_on: node.depends_on.map(reRootId) }),
  }));

const withPackages = (
  nodes: InventionProposedNode[],
  needs: (file: string) => readonly string[],
): InventionProposedNode[] =>
  nodes.map((node) => {
    if (node.kind === "split" || node.files === undefined) return node;
    const extra = [...new Set(node.files.flatMap((f) => needs(f)))];
    if (extra.length === 0) return node;
    const ids = [...new Set([...(node.depends_on ?? []), ...extra])];
    if (ids.length <= INVENTION_MAX_DEPENDENCIES)
      return { ...node, depends_on: ids };
    const packed = compressDependencies(node.node_id, ids, nodes);
    return packed.length <= INVENTION_MAX_DEPENDENCIES
      ? { ...node, depends_on: packed }
      : {
          ...node,
          kind: "undecided" as const,
          goal: `Split ${node.files.length} files (it depends on ${ids.length} nodes, over the ${INVENTION_MAX_DEPENDENCIES}-node limit)`,
          depends_on: ids,
        };
  });

/**
 * Lays the source proposal under `1.2` beside an "Existing software" subtree at
 * `1.1`: a balanced split over one existing leaf per package (a single package
 * is the leaf `1.1` itself). Every source leaf gains `depends_on` on the leaves
 * of the packages its files import, compressed when over the limit. The root is
 * a split with integration none; empty `imports` return the proposal unchanged.
 */
export const externalLayout = (
  source: readonly InventionProposedNode[],
  imports: ReadonlyMap<string, readonly ExternalPackage[]>,
): ExternalLayout | null => {
  const packages = uniquePackages(imports);
  const root = source.find((n) => n.node_id === "1");
  if (packages.length === 0 || root === undefined) return null;
  const tree: Tree = { nodes: [], ids: new Map() };
  const used = new Set(["existing software", "source files"]);
  used.add(root.title.toLowerCase());
  emit(tree, { id: EXISTING_ID, lo: 0, hi: packages.length }, packages, used);
  const needs = (file: string): string[] =>
    (imports.get(file) ?? []).flatMap((p) => tree.ids.get(keyOf(p)) ?? []);
  const uses = (p: ExternalPackage): number =>
    [...imports.values()].filter((l) => l.some((x) => keyOf(x) === keyOf(p)))
      .length;
  const head: InventionProposedNode = {
    node_id: "1",
    title: root.title,
    goal: root.goal,
    kind: "split",
    glue: GLUE,
  };
  const proposal = withPackages(
    [head, ...tree.nodes, ...sourceNodes(source, "Source files")],
    needs,
  );
  return {
    proposal,
    ids: new Set(
      tree.nodes.filter((n) => n.kind === "buildable").map((n) => n.node_id),
    ),
    commands: packages.flatMap((p) =>
      decisionCommands(p, tree.ids.get(keyOf(p)) as string, uses(p)),
    ),
  };
};
