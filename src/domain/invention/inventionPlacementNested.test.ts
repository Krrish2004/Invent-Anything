import { describe, expect, it } from "vitest";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { nestedSourceOf } from "./inventionNested.js";
import {
  built,
  file,
  ledgerOf,
  place,
  placed,
  planned,
  split,
} from "./inventionPlacement.fixture.js";

// A nested invention is a plain object cast to the node type, so this file type-checks whether
// or not the source union already has the `invention` member.
const nestedLeaf = (id: string, path: string): InventionNode =>
  ({
    ...planned(id, "x"),
    decision: {
      kind: "buildable",
      interface: "i",
      approach: "a",
      test_plan: "t",
      estimated_loc: 10,
      depends_on: [],
      existing: { source: { kind: "invention", path } },
    },
  }) as unknown as InventionNode;
// a.c (1.1.1 built), the nested invention in mm (1.1.2), c.c (1.2 built)
const withNested = (): InventionLedger =>
  ledgerOf([
    split("1"),
    split("1.1"),
    built("1.1.1", "src/a.c"),
    nestedLeaf("1.1.2", "mm"),
    built("1.2", "src/c.c"),
  ]);

describe("placeFiles with a nested invention", () => {
  it("refuses a new file inside the folder of a nested invention", () => {
    const result = place([file("mm/src/new.c")], {}, withNested());
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error).toEqual({
      rule: "file_owned_elsewhere",
      node_id: "1.1.2",
      message:
        "File mm/src/new.c lies in the folder of the nested invention at node 1.1.2; extend that invention in its own folder, not this tree.",
    });
    // Whole segments: mm2 is not inside mm.
    expect(place([file("mm2/new.c")], {}, withNested()).ok).toBe(true);
  });

  it("keeps the wording for a file that a node of the tree owns", () => {
    const result = place([file("src/a.c")], {}, withNested());
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error).toEqual({
      rule: "file_owned_elsewhere",
      node_id: "1.1.1",
      message: "File src/a.c already belongs to node 1.1.1; it is not new.",
    });
  });

  it("makes a file that imports a nested invention's file depend on the nested node", () => {
    const { placements, ledger } = placed(
      [file("src/glue.c")],
      { "src/glue.c": ["mm/src/pfa.h", "src/a.c"] },
      withNested(),
    );
    expect(placements[0]).toMatchObject({
      anchor: "1.1.2",
      side: "after",
      leafId: "1.1.2.2",
      depends_on: ["1.1.1", "1.1.2.1"],
    });
    expect(nestedSourceOf(ledger.nodes["1.1.2.1"])?.path).toBe("mm");
  });

  it("places a file next to a nested invention when nothing ties them", () => {
    // The nested leaf plans and builds no file, so a file that imports nothing of it goes after
    // the last leaf as in any tree.
    const { placements } = placed([file("src/lone.c")], {}, withNested());
    expect(placements[0]).toMatchObject({ anchor: "1.2", side: "after" });
  });
});
