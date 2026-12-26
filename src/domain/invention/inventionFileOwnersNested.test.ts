import { describe, expect, it } from "vitest";
import { fileOwnerLookup } from "./inventionFileOwners.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
} from "./inventionLedger.js";
import { nestedOwnerOf } from "./inventionNested.js";
import {
  built,
  hex,
  joined,
  ledgerOf,
  node,
  pinBuild,
  unit,
} from "./inventionNestedDigest.fixture.js";

// A nested decision is a plain object cast to the decision type, so this file type-checks whether
// or not the source union already has the `invention` member.
const nestedIn = (path: string): InventionDecision =>
  ({
    ...unit,
    existing: { source: { kind: "invention", path } },
  }) as unknown as InventionDecision;
// mm (1.1.1) holds mm/slab (1.1.2); 1.2 plans and built a file inside mm.
const withNested = (pin: InventionBuild | null = null): InventionLedger =>
  ledgerOf(
    node("1", joined),
    node("1.1", joined),
    node("1.1.1", nestedIn("mm"), pin),
    node("1.1.2", nestedIn("./mm/slab/")),
    node(
      "1.2",
      { ...unit, files: ["src/main.c", "mm/planned.c"] },
      built(2, { "mm/built.c": hex("a") }),
    ),
  );

describe("fileOwnerLookup with nested inventions", () => {
  it("gives a file inside a nested folder to the nested leaf, by whole segments", () => {
    const lookup = fileOwnerLookup(withNested());
    expect(lookup("mm/src/pfa.c")).toEqual({ id: "1.1.1", planned: true });
    expect(lookup("mm")).toEqual({ id: "1.1.1", planned: true });
    expect(lookup("mm2/x.c")).toBeUndefined();
    expect(lookup("src/mm/a.c")).toBeUndefined();
    expect(lookup("m")).toBeUndefined();
    expect(lookup("src/other.c")).toBeUndefined();
  });

  it("calls the nested leaf planned until it is pinned", () => {
    const pinned = fileOwnerLookup(withNested(pinBuild(4, hex("b"))));
    expect(pinned("mm/src/pfa.c")).toEqual({ id: "1.1.1", planned: false });
    // The other nested leaf has no pin yet.
    expect(pinned("mm/slab/a.c")).toEqual({ id: "1.1.2", planned: true });
    // A build with no pin, as a failed attempt leaves it, does not count.
    const unpinned = fileOwnerLookup(withNested(built(4, {})));
    expect(unpinned("mm/src/pfa.c")).toEqual({ id: "1.1.1", planned: true });
  });

  it("gives the innermost folder when folders nest and compares normalized paths", () => {
    const ledger = withNested();
    const lookup = fileOwnerLookup(ledger);
    expect(lookup("mm/slab/src/a.c")?.id).toBe("1.1.2");
    expect(lookup("./mm//src/../a.c")?.id).toBe("1.1.1");
    expect(lookup("mm/../boot/a.c")).toBeUndefined();
    const unowned = [
      "mm/src/pfa.c",
      "mm/slab",
      "mm/slab/src/a.c",
      "mm/slabs/a.c",
      "./mm/slab/../x.c",
      "boot/a.c",
      "mm2/x.c",
    ];
    for (const path of unowned)
      expect(lookup(path)?.id, path).toBe(nestedOwnerOf(ledger, path));
  });

  it("lets a node that built or plans a file win over the nested folder", () => {
    const lookup = fileOwnerLookup(withNested());
    expect(lookup("mm/built.c")).toEqual({ id: "1.2", planned: false });
    expect(lookup("mm/planned.c")).toEqual({ id: "1.2", planned: true });
  });

  it("gives the first leaf in post-order when two leaves name one folder", () => {
    // The record lists 1.2 first; the tree visits 1.1 first.
    const twice = ledgerOf(
      node("1.2", nestedIn("mm/")),
      node("1", joined),
      node("1.1", nestedIn("mm")),
    );
    expect(fileOwnerLookup(twice)("mm/a.c")?.id).toBe("1.1");
    expect(nestedOwnerOf(twice, "mm/a.c")).toBe("1.1");
  });

  it("finds no nested leaf that the tree does not reach", () => {
    // No node 1.2 is recorded, so the walk from the root never comes to 1.2.1.
    const stray = ledgerOf(node("1", unit), node("1.2.1", nestedIn("mm")));
    expect(fileOwnerLookup(stray)("mm/a.c")).toBeUndefined();
    expect(nestedOwnerOf(stray, "mm/a.c")).toBeUndefined();
  });
});
