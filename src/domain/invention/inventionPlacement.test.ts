import { describe, expect, it } from "vitest";
import {
  file,
  ledgerOf,
  place,
  placed,
  split,
} from "./inventionPlacement.fixture.js";
import { precedesInPostOrder } from "./inventionTreeShape.js";

// The trees and helpers are in inventionPlacement.fixture.ts. The cases past the chain limit are
// in inventionPlacementScale.test.ts, those with a nested invention in inventionPlacementNested.test.ts.

describe("placeFiles", () => {
  it("places a file after its latest dependency", () => {
    const { placements, ledger } = placed([file("src/new.ts")], {
      "src/new.ts": ["src/a.ts", "src/c.ts"],
    });
    expect(placements).toEqual([
      {
        path: "src/new.ts",
        anchor: "1.2",
        side: "after",
        leafId: "1.2.2",
        title: "New",
        goal: "Build src/new.ts (40 lines).",
        depends_on: ["1.1.1", "1.2.1"],
      },
    ]);
    expect(ledger.nodes["1.2.2"]?.title).toBe("New");
  });
  it("places a file right before its earliest importer", () => {
    const { placements } = placed([file("src/util.ts")], {
      "src/c.ts": ["src/util.ts"],
      "src/b.ts": ["src/util.ts"],
    });
    expect(placements[0]).toMatchObject({
      anchor: "1.1.2",
      side: "before",
      leafId: "1.1.2.1",
      depends_on: [],
    });
  });
  it("places a file with neither after the last leaf", () => {
    const { placements } = placed([file("src/lone.ts")], {});
    expect(placements[0]).toMatchObject({
      anchor: "1.2",
      side: "after",
      leafId: "1.2.2",
    });
  });
  it("places dependent new files in order; the second sees the first as its owner", () => {
    const { placements, ledger } = placed(
      [file("src/second.ts"), file("src/first.ts")],
      { "src/second.ts": ["src/first.ts"], "src/first.ts": ["src/a.ts"] },
    );
    expect(placements.map((p) => p.path)).toEqual([
      "src/first.ts",
      "src/second.ts",
    ]);
    // The second insert lands on the first leaf, so its reported id moves with it.
    expect(placements[0]).toMatchObject({
      anchor: "1.1.1",
      side: "after",
      leafId: "1.1.1.2.1",
    });
    expect(placements[1]).toMatchObject({
      anchor: "1.1.1.2",
      side: "after",
      leafId: "1.1.1.2.2",
      depends_on: ["1.1.1.2.1"],
    });
    expect(ledger.nodes["1.1.1.2.1"]?.title).toBe("First");
    expect(ledger.nodes["1.1.1.2.2"]?.title).toBe("Second");
    for (const placement of placements)
      expect(ledger.nodes[placement.leafId]?.title).toBe(placement.title);
  });
  it("places a new file imported only by another new file before that file's tree importer", () => {
    // helper.ts imports nothing in the tree and is imported only by the new
    // workflow.ts, which imports src/a.ts and is imported by src/b.ts.
    const { placements, ledger } = placed(
      [file("src/workflow.ts"), file("src/helper.ts")],
      {
        "src/workflow.ts": ["src/helper.ts", "src/a.ts"],
        "src/b.ts": ["src/workflow.ts"],
      },
    );
    const at = new Map(placements.map((p) => [p.path, p.leafId]));
    const helper = at.get("src/helper.ts") as string;
    const workflow = at.get("src/workflow.ts") as string;
    const b = Object.values(ledger.nodes).find(
      (node) =>
        node.decision?.kind === "buildable" &&
        node.decision.files?.includes("src/b.ts") === true,
    )?.node_id as string;
    expect(b).toBeDefined();
    expect(precedesInPostOrder(helper, workflow)).toBe(true);
    expect(precedesInPostOrder(workflow, b)).toBe(true);
    for (const placement of placements)
      for (const dep of placement.depends_on)
        expect(precedesInPostOrder(dep, placement.leafId)).toBe(true);
  });

  it("refuses a file whose importer comes before its dependency", () => {
    const result = place([file("src/new.ts")], {
      "src/new.ts": ["src/c.ts"],
      "src/a.ts": ["src/new.ts"],
    });
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("tree_order");
    expect(result.error.message).toContain("1.1.1");
  });
  it("refuses an importer inside the anchor itself", () => {
    const result = place([file("src/new.ts")], {
      "src/new.ts": ["src/a.ts"],
      "src/a.ts": ["src/new.ts"],
    });
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("tree_order");
  });
  it("keeps every depends_on before the new leaf in post-order", () => {
    const { placements } = placed([file("src/n1.ts"), file("src/n2.ts")], {
      "src/n1.ts": ["src/b.ts"],
      "src/n2.ts": ["src/n1.ts", "src/a.ts", "src/c.ts"],
    });
    for (const placement of placements)
      for (const dep of placement.depends_on)
        expect(precedesInPostOrder(dep, placement.leafId)).toBe(true);
  });
  it("humanizes the title and drops a directory-name prefix", () => {
    const { placements } = placed(
      [
        file("src/domain/invention/inventionSourceDocs.ts"),
        file("src/my_file-name.test.ts"),
      ],
      {},
    );
    expect(placements.map((p) => p.title)).toEqual([
      "Source docs",
      "My file name",
    ]);
  });
  it("refuses a file already owned by the tree", () => {
    const result = place([file("src/a.ts")], {});
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("file_owned_elsewhere");
  });
  it("propagates not_insertable when the tree has no leaf to anchor on", () => {
    const result = place(
      [file("src/new.ts")],
      {},
      ledgerOf([{ ...split("1"), decision: null }]),
    );
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("not_insertable");
  });
});

describe("placeFiles dependencies", () => {
  it("makes an existing importer outside the leaf's ancestors depend on it", () => {
    // new.ts goes right before src/c.ts (1.2), its only importer, so 1.2 must depend on it.
    const result = place([file("src/new.ts")], { "src/c.ts": ["src/new.ts"] });
    if (!result.ok) throw new Error(result.error.message);
    const { placements, dependencies, ledger } = result.value;
    const leaf = placements[0]?.leafId as string;
    const importer = dependencies[0]?.node_id as string;
    expect(dependencies).toEqual([{ node_id: importer, on: leaf }]);
    const decision = ledger.nodes[importer]?.decision;
    expect(
      decision?.kind === "buildable" && decision.depends_on.includes(leaf),
    ).toBe(true);
    expect(precedesInPostOrder(leaf, importer)).toBe(true);
  });

  it("adds no dependency for an importer that already contains the leaf", () => {
    const result = place([file("src/new.ts")], {
      "src/new.ts": ["src/a.ts"],
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.dependencies).toEqual([]);
  });
});
