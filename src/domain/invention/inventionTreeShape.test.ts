import { describe, expect, it } from "vitest";
import {
  childIdsOf,
  depthOf,
  isWithinSubtree,
  parentIdOf,
  postOrder,
  precedesInPostOrder,
  preOrder,
} from "./inventionTreeShape.js";

const tree: Record<string, unknown> = {
  "1": {},
  "1.1": {},
  "1.1.1": {},
  "1.1.2": {},
  "1.2": {},
  "1.2.1": {},
  "1.2.2": {},
};

describe("inventionTreeShape", () => {
  it("parentIdOf", () => {
    expect(parentIdOf("1")).toBeNull();
    expect(parentIdOf("1.2")).toBe("1");
    expect(parentIdOf("1.2.1")).toBe("1.2");
  });

  it("childIdsOf", () => {
    expect(childIdsOf("1")).toEqual(["1.1", "1.2"]);
    expect(childIdsOf("1.2")).toEqual(["1.2.1", "1.2.2"]);
  });

  it("depthOf", () => {
    expect(depthOf("1")).toBe(0);
    expect(depthOf("1.2")).toBe(1);
    expect(depthOf("1.2.1")).toBe(2);
  });

  it("isWithinSubtree compares whole segments", () => {
    expect(isWithinSubtree("1.1", "1.1")).toBe(true);
    expect(isWithinSubtree("1.1", "1.1.2.1")).toBe(true);
    expect(isWithinSubtree("1", "1.2")).toBe(true);
    expect(isWithinSubtree("1.1", "1.10")).toBe(false);
    expect(isWithinSubtree("1.1", "1.2.1")).toBe(false);
    expect(isWithinSubtree("1.1.1", "1.1")).toBe(false);
  });

  it("preOrder visits parents first, .1 before .2", () => {
    expect(preOrder(tree)).toEqual([
      "1",
      "1.1",
      "1.1.1",
      "1.1.2",
      "1.2",
      "1.2.1",
      "1.2.2",
    ]);
  });

  it("postOrder visits children first", () => {
    expect(postOrder(tree)).toEqual([
      "1.1.1",
      "1.1.2",
      "1.1",
      "1.2.1",
      "1.2.2",
      "1.2",
      "1",
    ]);
  });

  it("orders a subtree root", () => {
    expect(preOrder(tree, "1.2")).toEqual(["1.2", "1.2.1", "1.2.2"]);
    expect(postOrder(tree, "1.2")).toEqual(["1.2.1", "1.2.2", "1.2"]);
  });

  it("a missing id ends that branch and an absent root yields nothing", () => {
    const sparse = { "1": 0, "1.2": 0, "1.1.1": 0 };
    expect(preOrder(sparse)).toEqual(["1", "1.2"]);
    expect(postOrder(sparse)).toEqual(["1.2", "1"]);
    expect(preOrder(sparse, "1.3")).toEqual([]);
    expect(postOrder({}, "1")).toEqual([]);
  });

  it("ignores inherited properties", () => {
    expect(preOrder({}, "toString")).toEqual([]);
  });

  it("precedesInPostOrder agrees with postOrder index order", () => {
    const order = postOrder(tree);
    for (const [i, a] of order.entries()) {
      for (const [j, b] of order.entries()) {
        expect(precedesInPostOrder(a, b)).toBe(i < j);
      }
    }
  });

  it("precedesInPostOrder handles equality and descendants", () => {
    expect(precedesInPostOrder("1.2", "1.2")).toBe(false);
    expect(precedesInPostOrder("1.2.1", "1.2")).toBe(true);
    expect(precedesInPostOrder("1.2", "1.2.1")).toBe(false);
  });
});
