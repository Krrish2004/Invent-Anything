import { describe, expect, it } from "vitest";
import { buildableNode, reopenNode } from "./inventionLeafRules.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;

const node = (
  id: string,
  decision: InventionDecision | null = null,
): InventionNode => ({
  node_id: id,
  title: `Title ${id}`,
  goal: `Goal ${id}`,
  knowledge: null,
  decision,
  build: null,
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const buildable = (dependsOn: string[]): Buildable => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: dependsOn,
});
const split: InventionDecision = { kind: "split", glue: "g" };
// 1 split into 1.1 (leaf) and 1.2 (split into 1.2.1, 1.2.2).
const tree = (overrides: InventionNode[] = []): InventionLedger =>
  ledgerOf(
    [
      node("1", split),
      node("1.1"),
      node("1.2", split),
      node("1.2.1"),
      node("1.2.2"),
    ].map(
      (entry) => overrides.find((o) => o.node_id === entry.node_id) ?? entry,
    ),
  );
const target = (ledger: InventionLedger, id: string): InventionNode =>
  ledger.nodes[id] as InventionNode;

describe("reopenNode", () => {
  it("refuses an undecided node", () => {
    const ledger = tree();
    const result = reopenNode(ledger, target(ledger, "1.1"));
    expect(!result.ok && result.error.rule).toBe("not_decided");
  });
  it("refuses while a remaining node depends on the subtree", () => {
    const ledger = tree([node("1.1", buildable(["1.2.1"]))]);
    const result = reopenNode(ledger, target(ledger, "1.2"));
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("dependents_exist");
    expect(result.error.message).toContain("1.1");
  });
  it("clears the decision and removes the subtree without mutating the input", () => {
    const ledger = tree();
    const before = structuredClone(ledger);
    const result = reopenNode(ledger, target(ledger, "1.2"));
    if (!result.ok) throw new Error(result.error.message);
    expect(ledger).toEqual(before);
    expect(Object.keys(result.value.nodes).sort()).toEqual(["1", "1.1", "1.2"]);
    expect(result.value.nodes["1.2"]?.decision).toBeNull();
  });
});

describe("reopenNode with split dependencies", () => {
  const glued: InventionDecision = {
    kind: "split",
    glue: "g",
    depends_on: ["1.2.1"],
  };
  it("refuses while a remaining split node depends on a node below", () => {
    const ledger = tree([node("1.1", glued)]);
    const result = reopenNode(ledger, target(ledger, "1.2"));
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("dependents_exist");
    expect(result.error.message).toContain("1.1");
  });
});

describe("buildableNode", () => {
  it.each([
    ["a missing node", ["1.9"], "1.1"],
    ["a repeated node", ["1.1", "1.1"], "1.2.1"],
    ["a later node", ["1.2.2"], "1.1"],
    ["itself", ["1.1"], "1.1"],
    ["an ancestor", ["1.2"], "1.2.1"],
  ])("refuses a dependency on %s", (_label, dependsOn, id) => {
    const ledger = tree();
    const result = buildableNode(
      ledger,
      target(ledger, id),
      buildable(dependsOn),
    );
    expect(!result.ok && result.error.rule).toBe("invalid_dependency");
  });
  it("accepts an earlier leaf and leaves the input unchanged", () => {
    const ledger = tree();
    const before = structuredClone(ledger);
    const decision = buildable(["1.1"]);
    const result = buildableNode(ledger, target(ledger, "1.2.1"), decision);
    if (!result.ok) throw new Error(result.error.message);
    expect(ledger).toEqual(before);
    expect(result.value.nodes["1.2.1"]?.decision).toEqual(decision);
  });
});

describe("buildableNode with named files", () => {
  it("accepts, as event replay and adoption do, a leaf naming another node's file", () => {
    const ledger = tree([
      node("1.1", { ...buildable([]), files: ["src/codegen.mjs"] }),
    ]);
    const base = target(ledger, "1.2.1");
    const result = buildableNode(
      ledger,
      { ...base, title: "genProgram in src/codegen.mjs" },
      { ...buildable([]), files: ["src/program.mjs"] },
    );
    expect(result.ok).toBe(true);
  });
});
