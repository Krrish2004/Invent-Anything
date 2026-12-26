import { describe, expect, it } from "vitest";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import {
  asNestedSource,
  NESTED_MAX_DEPTH,
  nestedInventions,
  nestedOwnerOf,
  nestedSourceOf,
} from "./inventionNested.js";

// The replay round trip of a nested leaf is in inventionNestedReplay.test.ts.

const knowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const unit = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
};
const zod = { kind: "package", ecosystem: "npm", name: "zod", version: "4" };
// Nested nodes are plain objects cast to the node type, so this file type-checks whether or not
// the source union already has the `invention` member.
const node = (id: string, decision: object | null): InventionNode =>
  ({
    node_id: id,
    title: `T${id}`,
    goal: "g",
    knowledge,
    decision,
    build: null,
  }) as unknown as InventionNode;
const split = (id: string): InventionNode =>
  node(id, { kind: "split", glue: "g", integration: "none" });
const leaf = (id: string, existing?: object): InventionNode =>
  node(id, existing === undefined ? unit : { ...unit, existing });
const nested = (id: string, path: string, runner?: string): InventionNode => {
  const source = {
    kind: "invention",
    path,
    ...(runner !== undefined && { runner }),
  };
  return leaf(id, { source });
};
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});

describe("NESTED_MAX_DEPTH", () => {
  it("lets a run go three levels down", () => {
    expect(NESTED_MAX_DEPTH).toBe(3);
  });
});

describe("asNestedSource", () => {
  it("gives a nested source back as it is", () => {
    const source = { kind: "invention", path: "mm", runner: "c" };
    expect(asNestedSource(source)).toBe(source);
  });

  it("gives undefined for a source of another kind", () => {
    const file = { kind: "file", path: "boot/k.img", sha256: "c".repeat(64) };
    expect(asNestedSource(file)).toBeUndefined();
    expect(asNestedSource(zod)).toBeUndefined();
  });

  it("gives undefined for an invention source with no path text", () => {
    const numbered = { kind: "invention", path: 7 };
    expect(asNestedSource({ kind: "invention" })).toBeUndefined();
    expect(asNestedSource(numbered)).toBeUndefined();
  });
});

describe("nestedSourceOf", () => {
  it("gives the source of a nested leaf", () => {
    expect(nestedSourceOf(nested("1", "mm", "c"))).toEqual({
      kind: "invention",
      path: "mm",
      runner: "c",
    });
  });

  it("gives undefined for an ordinary existing leaf and for a leaf that is built", () => {
    expect(nestedSourceOf(leaf("1", { source: zod }))).toBeUndefined();
    expect(nestedSourceOf(leaf("1"))).toBeUndefined();
  });

  it("gives undefined for a split, an undecided node and no node", () => {
    expect(nestedSourceOf(split("1"))).toBeUndefined();
    expect(nestedSourceOf(node("1", null))).toBeUndefined();
    expect(nestedSourceOf(undefined)).toBeUndefined();
  });
});

describe("nestedInventions", () => {
  it("lists the nested leaves in post-order with their folders", () => {
    // The record holds the nodes in another order than the tree does.
    const ledger = ledgerOf(
      nested("1.2", "./drivers/gpu/", "kernel"),
      split("1"),
      leaf("1.1.2", { source: zod }),
      nested("1.1.1", "mm"),
      split("1.1"),
    );
    expect(nestedInventions(ledger)).toStrictEqual([
      { node_id: "1.1.1", path: "mm" },
      { node_id: "1.2", path: "drivers/gpu", runner: "kernel" },
    ]);
  });

  it("is empty for a tree with no nested leaf", () => {
    const plain = ledgerOf(split("1"), leaf("1.1"), leaf("1.2"));
    expect(nestedInventions(plain)).toEqual([]);
  });
});

describe("nestedOwnerOf", () => {
  const ledger = ledgerOf(
    split("1"),
    split("1.1"),
    nested("1.1.1", "mm"),
    nested("1.1.2", "mm/slab"),
    nested("1.2", "./drivers/gpu/"),
  );

  it("owns the folder and what lies below it, by whole segments", () => {
    expect(nestedOwnerOf(ledger, "mm")).toBe("1.1.1");
    expect(nestedOwnerOf(ledger, "mm/src/a.c")).toBe("1.1.1");
    expect(nestedOwnerOf(ledger, "mm2/x.c")).toBeUndefined();
    expect(nestedOwnerOf(ledger, "src/mm/a.c")).toBeUndefined();
    expect(nestedOwnerOf(ledger, "drivers/net/e1000.c")).toBeUndefined();
    expect(nestedOwnerOf(ledger, "drivers")).toBeUndefined();
  });

  it("compares normalized paths", () => {
    expect(nestedOwnerOf(ledger, "./mm//src/../a.c")).toBe("1.1.1");
    expect(nestedOwnerOf(ledger, "drivers/gpu/")).toBe("1.2");
    expect(nestedOwnerOf(ledger, "drivers/gpu/src/fb.c")).toBe("1.2");
    expect(nestedOwnerOf(ledger, "mm/../boot/a.c")).toBeUndefined();
  });

  it("gives the longest folder when folders nest", () => {
    expect(nestedOwnerOf(ledger, "mm/slab/src/a.c")).toBe("1.1.2");
    expect(nestedOwnerOf(ledger, "mm/slab")).toBe("1.1.2");
  });

  it("skips the excepted node", () => {
    expect(nestedOwnerOf(ledger, "mm/slab/src/a.c", "1.1.2")).toBe("1.1.1");
    expect(nestedOwnerOf(ledger, "mm/slab", "1.1.2")).toBe("1.1.1");
    expect(nestedOwnerOf(ledger, "drivers/gpu", "1.2")).toBeUndefined();
  });

  it("gives the first leaf in post-order when two leaves name one folder", () => {
    const twice = ledgerOf(
      split("1"),
      nested("1.1", "mm"),
      nested("1.2", "mm/"),
    );
    expect(nestedOwnerOf(twice, "mm/a.c")).toBe("1.1");
    expect(nestedOwnerOf(twice, "mm/a.c", "1.1")).toBe("1.2");
  });

  it("gives no file to a leaf whose folder is the workspace itself", () => {
    const whole = ledgerOf(nested("1", "./"));
    expect(nestedOwnerOf(whole, "src/a.c")).toBeUndefined();
    expect(nestedOwnerOf(whole, "/src/a.c")).toBeUndefined();
  });
});
