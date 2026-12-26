import { describe, expect, it } from "vitest";
import { insertLeaf } from "./inventionInsert.js";
import { INVENTION_MAX_DEPTH, INVENTION_MAX_NODES } from "./inventionLedger.js";
import type {
  InventionBuild,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import { inventionStatuses } from "./inventionStatus.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const build = (
  id: number,
  upstream: (number | null)[] = [],
): InventionBuild => ({
  build_id: id,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 5,
  test_command: ["t"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: upstream,
});
const leaf = (
  id: string,
  buildId: number,
  deps: string[] = [],
): InventionNode => ({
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
    depends_on: deps,
  },
  build: build(buildId, deps.length > 0 ? [1] : []),
});
const splitOf = (
  id: string,
  buildId: number,
  upstream: number[],
): InventionNode => ({
  ...leaf(id, 1),
  decision: { kind: "split", glue: "g" },
  build: build(buildId, upstream),
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 9,
  nodes: Object.fromEntries(nodes.map((node) => [node.node_id, node])),
});
// 1 -> 1.1 (-> 1.1.1, 1.1.2), 1.2 (depends on 1.1.1); every node built.
const tree = (): InventionLedger =>
  ledgerOf([
    splitOf("1", 5, [3, 4]),
    splitOf("1.1", 3, [1, 2]),
    leaf("1.1.1", 1),
    leaf("1.1.2", 2),
    leaf("1.2", 4, ["1.1.1"]),
  ]);
const extra = { title: "New part", goal: "Do the new part." };
const insert = (anchor: string, side: "after" | "before", ledger = tree()) => {
  const before = structuredClone(ledger);
  const result = insertLeaf(ledger, anchor, side, extra);
  expect(ledger).toEqual(before);
  if (result.ok)
    expect(inventionLedgerProblems(result.value.ledger)).toEqual([]);
  return result;
};
const done = (anchor: string, side: "after" | "before", ledger = tree()) => {
  const result = insert(anchor, side, ledger);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const dependsOf = (ledger: InventionLedger, id: string) => {
  const decision = ledger.nodes[id]?.decision;
  return decision?.kind === "buildable" ? decision.depends_on : undefined;
};

describe("insertLeaf placement", () => {
  it("inserts after a leaf: the leaf moves to .1 and the new leaf is .2", () => {
    const { ledger, leafId } = done("1.1.1", "after");
    expect(leafId).toBe("1.1.1.2");
    expect(ledger.nodes["1.1.1.1"]?.title).toBe("Title 1.1.1");
    expect(ledger.nodes["1.1.1.1"]?.build).toEqual(build(1));
    expect(ledger.nodes["1.1.1.2"]).toEqual({
      node_id: "1.1.1.2",
      title: "New part",
      goal: "Do the new part.",
      knowledge: null,
      decision: null,
      build: null,
    });
    expect(ledger.revision).toBe(10);
  });
  it("inserts before a leaf: the new leaf is .1 and the leaf moves to .2", () => {
    const { ledger, leafId } = done("1.1.2", "before");
    expect(leafId).toBe("1.1.2.1");
    expect(ledger.nodes["1.1.2.2"]?.title).toBe("Title 1.1.2");
    expect(ledger.nodes["1.1.2.1"]?.title).toBe("New part");
  });
  it("writes the split at the anchor with the plan's text", () => {
    const { ledger } = done("1.1.1", "after");
    expect(ledger.nodes["1.1.1"]).toEqual({
      node_id: "1.1.1",
      title: "Title 1.1.1 and New part",
      goal: "Goal 1.1.1. Then: Do the new part.",
      knowledge: {
        what_it_is: "Groups Title 1.1.1 with New part.",
        what_it_does: "Joins the two; both children's tests run together.",
        sources: [{ basis: "derived", reference: "extend_invention_tree" }],
      },
      decision: {
        kind: "split",
        glue: "no glue; both children's tests together",
      },
      build: null,
    });
  });

  it("marks the split integration none only when the insert says so", () => {
    const marked = insertLeaf(tree(), "1.1.1", "after", {
      ...extra,
      integration: "none",
    });
    if (!marked.ok) throw new Error(marked.error.message);
    const decision = marked.value.ledger.nodes["1.1.1"]?.decision;
    expect(decision?.kind === "split" && decision.integration).toBe("none");
  });
  it("truncates the split title and goal to their limits", () => {
    const long = leaf("1.1.1", 1);
    const ledger = {
      ...tree(),
      nodes: {
        ...tree().nodes,
        "1.1.1": { ...long, title: "t".repeat(200), goal: "g".repeat(4000) },
      },
    };
    const { ledger: next } = done("1.1.1", "after", ledger);
    expect(next.nodes["1.1.1"]?.title).toHaveLength(200);
    expect(next.nodes["1.1.1"]?.goal).toHaveLength(4000);
  });
  it("inserts on a split anchor, moving deep descendants and rewriting depends_on", () => {
    const { ledger, leafId } = done("1.1", "after");
    expect(leafId).toBe("1.1.2");
    expect(Object.keys(ledger.nodes).sort()).toEqual(
      ["1", "1.1", "1.1.1", "1.1.1.1", "1.1.1.2", "1.1.2", "1.2"].sort(),
    );
    expect(ledger.nodes["1.1.1"]?.decision).toEqual({
      kind: "split",
      glue: "g",
    });
    expect(ledger.nodes["1.1.1.1"]?.title).toBe("Title 1.1.1");
    expect(dependsOf(ledger, "1.2")).toEqual(["1.1.1.1"]);
  });
  it("rewrites a dependency on the anchor itself to its new place", () => {
    const { ledger } = done("1.1.1", "before");
    expect(dependsOf(ledger, "1.2")).toEqual(["1.1.1.2"]);
  });
  it("leaves unrelated depends_on untouched", () => {
    const { ledger } = done("1.2", "after");
    expect(dependsOf(ledger, "1.2.1")).toEqual(["1.1.1"]);
  });
});

describe("insertLeaf status", () => {
  it("keeps moved nodes complete and makes the anchor's parents stale", () => {
    const { ledger } = done("1.1.1", "after");
    const statuses = inventionStatuses(ledger);
    expect(statuses.get("1.1.1.1")).toBe("complete");
    expect(statuses.get("1.1.2")).toBe("complete");
    expect(statuses.get("1.2")).toBe("complete");
    expect(statuses.get("1.1.1")).toBe("waiting");
    expect(statuses.get("1.1.1.2")).toBe("needs_knowledge");
    expect(statuses.get("1.1")).not.toBe("complete");
    expect(statuses.get("1")).not.toBe("complete");
  });
});

describe("insertLeaf refusals", () => {
  it.each([["1"], ["1.9"], ["nope"]])(
    "refuses anchor %s as not_insertable",
    (anchor) => {
      const result = insert(anchor, "after");
      if (result.ok) throw new Error("expected a refusal");
      expect(result.error.rule).toBe("not_insertable");
    },
  );
  it("refuses a subtree that would pass the depth limit, and allows one at the limit", () => {
    const at = (segments: number) => {
      const id = Array(segments).fill("1").join(".");
      const base = ledgerOf([
        splitOf("1", 3, [1, 2]),
        leaf("1.1", 1),
        leaf("1.2", 2),
      ]);
      return {
        id,
        ledger: { ...base, nodes: { ...base.nodes, [id]: leaf(id, 1) } },
      };
    };
    const over = at(INVENTION_MAX_DEPTH + 1);
    const result = insertLeaf(over.ledger, over.id, "after", extra);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("depth_limit");
    const fits = at(INVENTION_MAX_DEPTH);
    expect(insertLeaf(fits.ledger, fits.id, "after", extra).ok).toBe(true);
  });
  it("refuses when two more nodes would pass the node limit", () => {
    const filler = Array.from({ length: INVENTION_MAX_NODES - 2 - 5 }, (_, i) =>
      leaf(`x${i}`, 1),
    );
    const fits = ledgerOf([...Object.values(tree().nodes), ...filler]);
    expect(insertLeaf(fits, "1.1.1", "after", extra).ok).toBe(true);
    const full = ledgerOf([...Object.values(fits.nodes), leaf("y", 1)]);
    const result = insertLeaf(full, "1.1.1", "after", extra);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("node_limit");
  });
});
