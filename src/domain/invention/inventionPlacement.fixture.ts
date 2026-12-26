import { expect } from "vitest";
import { insertLeaf } from "./inventionInsert.js";
import type {
  InventionBuild,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import { placeFiles } from "./inventionPlacement.js";
import type { InventionPlacement } from "./inventionPlacement.js";
import { depthOf } from "./inventionTreeShape.js";

// Small trees and helpers for the tests of inventionPlacement.ts.

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const build = (id: number, paths: string[]): InventionBuild => ({
  build_id: id,
  passed: true,
  attempts: 1,
  files: paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 })),
  test_files: [],
  loc: 5,
  test_command: ["t"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
export const built = (id: string, path: string): InventionNode => ({
  node_id: id,
  title: `Title ${id}`,
  goal: `Goal ${id}.`,
  knowledge,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 10,
    depends_on: [],
  },
  build: build(id.length, [path]),
});
export const planned = (id: string, path: string): InventionNode => ({
  ...built(id, path),
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 10,
    depends_on: [],
    files: [path],
  },
  build: null,
});
export const split = (id: string): InventionNode => ({
  ...built(id, "x"),
  decision: { kind: "split", glue: "g" },
  build: null,
});
export const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 9,
  nodes: Object.fromEntries(nodes.map((node) => [node.node_id, node])),
});
// a.ts (1.1.1 built), b.ts (1.1.2 planned), c.ts (1.2 built)
export const tree = (): InventionLedger =>
  ledgerOf([
    split("1"),
    split("1.1"),
    built("1.1.1", "src/a.ts"),
    planned("1.1.2", "src/b.ts"),
    built("1.2", "src/c.ts"),
  ]);
// The same tree, but 1.1 is a split with glue of its own: src/glue.ts above a.ts and b.ts.
export const glued = (): InventionLedger =>
  ledgerOf([
    split("1"),
    { ...split("1.1"), build: build(3, ["src/glue.ts"]) },
    built("1.1.1", "src/a.ts"),
    planned("1.1.2", "src/b.ts"),
    built("1.2", "src/c.ts"),
  ]);
const imp = (entries: Record<string, string[]>) =>
  new Map(Object.entries(entries));
export const file = (path: string, loc = 40) => ({ path, loc });
export const place = (
  files: { path: string; loc: number }[],
  imports: Record<string, string[]>,
  ledger = tree(),
) => {
  const before = structuredClone(ledger);
  const result = placeFiles(ledger, files, imp(imports));
  expect(ledger).toEqual(before);
  if (result.ok)
    expect(inventionLedgerProblems(result.value.ledger)).toEqual([]);
  return result;
};
export const placed = (
  files: { path: string; loc: number }[],
  imports: Record<string, string[]>,
  ledger = tree(),
) => {
  const result = place(files, imports, ledger);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

// New files src/n01.ts, src/n02.ts and so on; placeFiles takes them in path order.
export const newPaths = (count: number): string[] =>
  Array.from(
    { length: count },
    (_, index) => `src/n${String(index + 1).padStart(2, "0")}.ts`,
  );
export const newFiles = (count: number) =>
  newPaths(count).map((path) => file(path));
// Each of the new files imports the one dependency.
export const sharing = (
  count: number,
  dependency: string,
): Record<string, string[]> =>
  Object.fromEntries(newPaths(count).map((path) => [path, [dependency]]));
export const spots = (placements: readonly InventionPlacement[]) =>
  placements.map(({ anchor, side, leafId }) => [anchor, side, leafId]);
// The inserts as the extend workflow logs them: in order, at the anchors and sides reported.
export const replay = (
  placements: readonly InventionPlacement[],
  ledger: InventionLedger,
): InventionLedger =>
  placements.reduce((current, { anchor, side, title, goal }) => {
    const next = insertLeaf(current, anchor, side, {
      title,
      goal,
      integration: "none",
    });
    if (!next.ok) throw new Error(next.error.message);
    return next.value.ledger;
  }, ledger);
export const deepest = (ledger: InventionLedger): number =>
  Math.max(...Object.keys(ledger.nodes).map(depthOf));
export const builderOf = (ledger: InventionLedger, path: string): string => {
  const owner = Object.values(ledger.nodes).find((node) =>
    node.build?.files.some((entry) => entry.path === path),
  );
  if (owner === undefined) throw new Error(`no node built ${path}`);
  return owner.node_id;
};
