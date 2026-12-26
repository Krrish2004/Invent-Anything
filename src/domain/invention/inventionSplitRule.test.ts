import { describe, expect, it } from "vitest";
import { INVENTION_MAX_DEPTH, INVENTION_MAX_NODES } from "./inventionLedger.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { dependencyViolation, splitNode } from "./inventionSplitRule.js";
import type { InventionSplitInput } from "./inventionSplitRule.js";

const node = (id: string): InventionNode => ({
  node_id: id,
  title: `Title ${id}`,
  goal: `Goal ${id}`,
  knowledge: null,
  decision: null,
  build: null,
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const splitInput = (titles: string[]): InventionSplitInput => ({
  kind: "split",
  glue: "g",
  children: titles.map((title) => ({ title, goal: `goal of ${title}` })),
});
const ruleOf = (ledger: InventionLedger, id: string, titles: string[]) => {
  const result = splitNode(
    ledger,
    ledger.nodes[id] as InventionNode,
    splitInput(titles),
  );
  if (result.ok) throw new Error("expected a refusal");
  return result.error.rule;
};

describe("splitNode dependencies", () => {
  // 1 -> 1.1 (leaf), 1.2 (to be split)
  const tree = () =>
    ledgerOf([
      { ...node("1"), decision: { kind: "split", glue: "g" } },
      node("1.1"),
      node("1.2"),
    ]);
  const split = (dependsOn: string[]) =>
    splitNode(tree(), tree().nodes["1.2"] as InventionNode, {
      ...splitInput(["a", "b"]),
      depends_on: dependsOn,
    });
  it("stores an earlier dependency on the decision", () => {
    const result = split(["1.1"]);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.nodes["1.2"]?.decision).toEqual({
      kind: "split",
      glue: "g",
      depends_on: ["1.1"],
    });
  });
  it.each([
    ["a later node", ["2"]],
    ["a missing node", ["1.9"]],
    ["a repeated node", ["1.1", "1.1"]],
    ["its own child", ["1.2.1"]],
    ["itself", ["1.2"]],
    ["its parent", ["1"]],
  ])("refuses a dependency on %s", (_label, dependsOn) => {
    const result = split(dependsOn);
    expect(!result.ok && result.error.rule).toBe("invalid_dependency");
  });
  it("omits an empty depends_on from the decision", () => {
    const result = split([]);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.nodes["1.2"]?.decision).toEqual({
      kind: "split",
      glue: "g",
    });
  });
});

describe("splitNode", () => {
  it.each([[["a"]], [["a", "b", "c"]], [[]]])(
    "refuses %j children as binary_split",
    (titles) => {
      expect(ruleOf(ledgerOf([node("1")]), "1", titles)).toBe("binary_split");
    },
  );
  it.each([
    [["Same", "  same "]],
    [["x", "Title   1"]],
    [["TITLE 1", "y"]],
    [["Tab\tbed  name", "tab bed\nNAME"]],
  ])("refuses trivial split %j", (titles) => {
    expect(ruleOf(ledgerOf([node("1")]), "1", titles)).toBe("trivial_split");
  });
  it("refuses a split at the depth limit", () => {
    const deep = `1${".1".repeat(INVENTION_MAX_DEPTH)}`;
    expect(ruleOf(ledgerOf([node(deep)]), deep, ["a", "b"])).toBe(
      "depth_limit",
    );
  });
  it("refuses a split that exceeds the node limit", () => {
    const filler = Array.from({ length: INVENTION_MAX_NODES - 1 }, (_, index) =>
      node(`filler-${index}`),
    );
    expect(ruleOf(ledgerOf([node("1"), ...filler]), "1", ["a", "b"])).toBe(
      "node_limit",
    );
  });
  it("adds both children, records the glue and leaves the input unchanged", () => {
    const ledger = ledgerOf([node("1")]);
    const before = structuredClone(ledger);
    const result = splitNode(ledger, node("1"), splitInput(["Left", "Right"]));
    if (!result.ok) throw new Error(result.error.message);
    expect(ledger).toEqual(before);
    expect(result.value.revision).toBe(2);
    expect(result.value.nodes["1"]?.decision).toEqual({
      kind: "split",
      glue: "g",
    });
    expect(result.value.nodes["1.1"]).toEqual({
      ...node("1.1"),
      title: "Left",
      goal: "goal of Left",
    });
    expect(result.value.nodes["1.2"]?.title).toBe("Right");
  });
});

describe("dependencyViolation", () => {
  it("returns ok for none or earlier nodes and a violation otherwise", () => {
    const ledger = ledgerOf(
      ["1", "1.1", "1.2", "1.2.1", "1.2.2"].map((id) => node(id)),
    );
    expect(dependencyViolation(ledger, "1.2.1", []).ok).toBe(true);
    expect(dependencyViolation(ledger, "1.2.1", ["1.1"]).ok).toBe(true);
    const bad = dependencyViolation(ledger, "1.1", ["1.2.2"]);
    if (bad.ok) throw new Error("expected a violation");
    expect(bad.error).toEqual({
      rule: "invalid_dependency",
      node_id: "1.1",
      message:
        "Dependency 1.2.2 does not come before this node in post-order (it is this node, an ancestor or a later node). Depend only on distinct existing nodes that are built earlier.",
    });
  });
});
