import { describe, expect, it } from "vitest";
import { inventionLedgerProblems } from "./inventionModel.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";
import { swapSubtrees } from "./inventionSwap.js";

const knowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const buildable = (depends_on: string[] = []): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
});
const built = (build_id: number, upstream: number[] = []): InventionBuild => ({
  build_id,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 0,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: upstream,
});
const node = (
  id: string,
  decision: InventionDecision,
  build: InventionBuild,
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: `G${id}`,
  knowledge,
  decision,
  build,
});
const split: InventionDecision = { kind: "split", glue: "g" };
// 1 -> (1.1 -> 1.1.1, 1.1.2), (1.2 -> 1.2.1, 1.2.2); leaf builds 2..5.
const tree = (deps: Record<string, string[]> = {}): InventionLedger => {
  const leaf = (id: string, buildId: number) =>
    node(id, buildable(deps[id] ?? []), built(buildId));
  const nodes = [
    node("1", split, built(8, [6, 7])),
    node("1.1", split, built(6, [2, 3])),
    node("1.2", split, built(7, [4, 5])),
    leaf("1.1.1", 2),
    leaf("1.1.2", 3),
    leaf("1.2.1", 4),
    leaf("1.2.2", 5),
  ];
  return {
    format: "rea.invention-ledger",
    version: 1,
    name: "n",
    revision: 10,
    nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
  };
};
const swapped = (ledger: InventionLedger, a: string, b: string) => {
  const result = swapSubtrees(ledger, a, b);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const rule = (ledger: InventionLedger, a: string, b: string) => {
  const result = swapSubtrees(ledger, a, b);
  return result.ok ? null : result.error.rule;
};

describe("swapSubtrees", () => {
  it("moves whole subtrees, keeping each node's content and build", () => {
    const next = swapped(tree(), "1.1", "1.2");
    expect(next.revision).toBe(11);
    expect(next.nodes["1.1.1"]).toMatchObject({
      node_id: "1.1.1",
      title: "T1.2.1",
      build: { build_id: 4 },
    });
    expect(next.nodes["1.2"]?.title).toBe("T1.1");
    expect(Object.keys(next.nodes).sort()).toEqual(
      Object.keys(tree().nodes).sort(),
    );
    expect(inventionLedgerProblems(next)).toEqual([]);
  });

  it("is its own inverse apart from the revision", () => {
    const back = swapped(swapped(tree(), "1.1", "1.2"), "1.1", "1.2");
    expect(back.nodes).toEqual(tree().nodes);
  });

  it("swaps leaves under different parents and rewrites depends_on", () => {
    const ledger = tree({ "1.2.2": ["1.1.1"] });
    const next = swapped(ledger, "1.1.1", "1.2.1");
    const decision = next.nodes["1.2.2"]?.decision;
    expect(decision).toMatchObject({ depends_on: ["1.2.1"] });
  });

  it("leaves ancestors ready_to_build while swapped nodes stay complete", () => {
    const statuses = inventionStatuses(swapped(tree(), "1.1.1", "1.2.1"));
    expect(statuses.get("1.1.1")).toBe("complete");
    expect(statuses.get("1.2.1")).toBe("complete");
    expect(statuses.get("1.1")).toBe("ready_to_build");
    expect(statuses.get("1.2")).toBe("ready_to_build");
    expect(statuses.get("1")).toBe("waiting");
  });

  it("refuses ids that are equal, the root, nested, or unknown", () => {
    expect(rule(tree(), "1.1", "1.1")).toBe("not_swappable");
    expect(rule(tree(), "1", "1.1")).toBe("not_swappable");
    expect(rule(tree(), "1.1", "1.1.2")).toBe("not_swappable");
    expect(rule(tree(), "1.1", "1.3")).toBe("unknown_node");
    expect(rule(tree(), "1.9", "1.1")).toBe("unknown_node");
  });

  it("does not treat 1.1 as the prefix of 1.10", () => {
    const ledger = tree();
    expect(rule(ledger, "1.1.1", "1.1.2")).toBeNull();
  });

  it("refuses a swap that puts a dependency after its dependent", () => {
    const ledger = tree({ "1.2.1": ["1.1.2"] });
    const result = swapSubtrees(ledger, "1.1", "1.2");
    expect(result).toMatchObject({
      ok: false,
      error: { rule: "tree_order", node_id: "1.1.1" },
    });
    if (!result.ok) expect(result.error.message).toContain("1.2.2");
  });
});
