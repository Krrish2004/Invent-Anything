import { describe, expect, it } from "vitest";
import { fileOwnerLookup } from "./inventionFileOwners.js";
import type { FileOwner } from "./inventionFileOwners.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
} from "./inventionLedger.js";
import {
  built,
  fact,
  hex,
  joined,
  ledgerOf,
  node,
  unit,
} from "./inventionNestedDigest.fixture.js";

// The cases with a nested invention are in inventionFileOwnersNested.test.ts.

const planning = (...files: string[]): InventionDecision => ({
  ...unit,
  files,
});
const building = (...paths: string[]): InventionBuild =>
  built(2, Object.fromEntries(paths.map((path) => [path, hex("a")])));

// The scan of ownerOf in inventionImportAudit.ts as it was before the lookup, kept as the
// reference the lookup must agree with.
const scannedOwner = (
  ledger: InventionLedger,
  path: string,
): FileOwner | undefined => {
  const nodes = Object.values(ledger.nodes);
  const builtBy = nodes.find((other) =>
    other.build?.files.some((file) => file.path === path),
  );
  if (builtBy !== undefined) return { id: builtBy.node_id, planned: false };
  const plannedBy = nodes.find(
    (other) =>
      other.decision?.kind === "buildable" &&
      other.decision.files?.includes(path) === true,
  );
  return plannedBy === undefined
    ? undefined
    : { id: plannedBy.node_id, planned: true };
};

// The record holds the nodes in another order than the tree does: 1.2.2 comes before 1.1.1.
const tree = (): InventionLedger =>
  ledgerOf(
    node("1", joined, building("src/glue.ts")),
    node(
      "1.2.2",
      planning("src/shared.ts", "src/a.ts"),
      building("src/twice.ts"),
    ),
    node("1.1", joined),
    node(
      "1.1.1",
      planning("src/a.ts", "src/a2.ts"),
      building("src/a.ts", "src/twice.ts"),
    ),
    node("1.1.2", planning("src/b.ts", "src/shared.ts", "src/c.ts")),
    node("1.2", joined),
    node("1.2.1", joined),
    node("1.2.1.1", unit, { ...building("src/c.ts"), passed: false }),
    node("1.2.1.2", fact),
  );
const OWNED = [
  "src/glue.ts",
  "src/a.ts",
  "src/a2.ts",
  "src/b.ts",
  "src/c.ts",
  "src/shared.ts",
  "src/twice.ts",
];
const ABSENT = ["src/none.ts", "src", "", "src/a.ts/", "./src/a.ts", "SRC/A"];

describe("fileOwnerLookup", () => {
  it("agrees with the scan for every path of the tree and for absent ones", () => {
    const ledger = tree();
    const before = structuredClone(ledger);
    const lookup = fileOwnerLookup(ledger);
    for (const path of [...OWNED, ...ABSENT])
      expect(lookup(path), path).toEqual(scannedOwner(ledger, path));
    for (const path of OWNED) expect(lookup(path), path).toBeDefined();
    for (const path of ABSENT) expect(lookup(path), path).toBeUndefined();
    expect(ledger).toEqual(before);
  });

  it("lets a built owner win over a planned one, wherever each stands", () => {
    const lookup = fileOwnerLookup(tree());
    // 1.2.2 plans src/a.ts and comes first in the record, but 1.1.1 built it.
    expect(lookup("src/a.ts")).toEqual({ id: "1.1.1", planned: false });
    expect(lookup("src/glue.ts")).toEqual({ id: "1", planned: false });
    expect(lookup("src/a2.ts")).toEqual({ id: "1.1.1", planned: true });
    expect(lookup("src/b.ts")).toEqual({ id: "1.1.2", planned: true });
  });

  it("counts a failed build as the owner", () => {
    // 1.1.2 plans src/c.ts; the failed build of 1.2.1.1 holds it.
    const owner = fileOwnerLookup(tree())("src/c.ts");
    expect(owner).toEqual({ id: "1.2.1.1", planned: false });
  });

  it("gives a path two nodes name to the first of them in the record", () => {
    const lookup = fileOwnerLookup(tree());
    expect(lookup("src/twice.ts")).toEqual({ id: "1.2.2", planned: false });
    expect(lookup("src/shared.ts")).toEqual({ id: "1.2.2", planned: true });
  });

  it("agrees with the scan on a ledger of 300 nodes whose paths collide", () => {
    const nodes = Array.from({ length: 300 }, (_, index) =>
      node(
        `n${index}`,
        planning(`src/p${index % 170}.ts`, `src/q${index % 90}.ts`),
        index % 3 === 0 ? building(`src/p${(index * 7) % 200}.ts`) : null,
      ),
    );
    const ledger = ledgerOf(...nodes);
    const lookup = fileOwnerLookup(ledger);
    // Past 200 no node names the path, so absent paths are compared too.
    for (let index = 0; index < 210; index += 1) {
      for (const path of [`src/p${index}.ts`, `src/q${index}.ts`])
        expect(lookup(path), path).toEqual(scannedOwner(ledger, path));
    }
    expect(lookup("src/p0.ts")).toEqual({ id: "n0", planned: false });
    expect(lookup("src/q89.ts")).toEqual({ id: "n89", planned: true });
  });

  it("answers for the ledger it was made for and keeps nothing between calls", () => {
    const first = ledgerOf(node("1", planning("src/a.ts")));
    const second = ledgerOf(node("1", planning("src/b.ts")));
    const lookup = fileOwnerLookup(first);
    const other = fileOwnerLookup(second);
    expect(other("src/a.ts")).toBeUndefined();
    expect(other("src/b.ts")).toEqual({ id: "1", planned: true });
    expect(lookup("src/a.ts")).toEqual({ id: "1", planned: true });
    expect(lookup("src/b.ts")).toBeUndefined();
  });

  it("finds no folder owner in a tree with no nested leaf", () => {
    const lookup = fileOwnerLookup(tree());
    expect(lookup("mm/src/pfa.c")).toBeUndefined();
    expect(lookup("src/sub/x.ts")).toBeUndefined();
  });
});
