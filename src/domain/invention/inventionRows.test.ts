import { describe, expect, it } from "vitest";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  inventionDetail,
  inventionRow,
  inventionRows,
} from "./inventionRows.js";
import { inventionStatuses } from "./inventionStatus.js";

const sources = [{ basis: "observed" as const, reference: "ref" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };
const build: InventionBuild = {
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 42,
  test_command: ["t"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
};
const split: InventionDecision = { kind: "split", glue: "join them" };
const atomic: InventionDecision = {
  kind: "atomic_fact",
  statement: "s",
  sources,
};
const blocked: InventionDecision = {
  kind: "blocked",
  constraint: "c",
  unblock_condition: null,
};
const buildable = (depends_on: string[] = []): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
});
const node = (
  node_id: string,
  decision: InventionDecision | null,
  built: InventionBuild | null = null,
): InventionNode => ({
  node_id,
  title: `Title ${node_id}`,
  goal: "goal",
  knowledge: decision === null ? null : knowledge,
  decision,
  build: built,
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((item) => [item.node_id, item])),
});
const tree = ledgerOf([
  node("1", split),
  node("1.1", split),
  node("1.2", buildable(["1.1.1"])),
  node("1.1.1", buildable(), build),
  node("1.1.2", atomic),
  node("1.2.1", blocked),
  node("1.2.2", null),
]);
const statuses = inventionStatuses(tree);

describe("inventionRows", () => {
  it("lists a seven-node tree in pre-order", () => {
    expect(inventionRows(tree, statuses).map((row) => row.node_id)).toEqual([
      "1",
      "1.1",
      "1.1.1",
      "1.1.2",
      "1.2",
      "1.2.1",
      "1.2.2",
    ]);
  });

  it("lists only a subtree when given a root", () => {
    const rows = inventionRows(tree, statuses, "1.1");
    expect(rows.map((row) => row.node_id)).toEqual(["1.1", "1.1.1", "1.1.2"]);
  });

  it("reports each decision kind and undecided", () => {
    const kinds = inventionRows(tree, statuses).map((row) => row.kind);
    expect(kinds).toEqual([
      "split",
      "split",
      "buildable",
      "atomic_fact",
      "buildable",
      "blocked",
      "undecided",
    ]);
  });

  it("reports loc from the build or null", () => {
    expect(inventionRow(tree, statuses, "1.1.1")).toEqual({
      node_id: "1.1.1",
      title: "Title 1.1.1",
      kind: "buildable",
      status: "complete",
      loc: 42,
    });
    expect(inventionRow(tree, statuses, "1.2.2").loc).toBeNull();
    expect(inventionRow(tree, statuses, "1.2.2").status).toBe(
      "needs_knowledge",
    );
  });

  it("falls back to needs_knowledge when a status is missing", () => {
    expect(inventionRow(tree, new Map(), "1.1.1").status).toBe(
      "needs_knowledge",
    );
  });
});

describe("inventionDetail", () => {
  const detailOf = (id: string) => {
    const result = inventionDetail(tree, statuses, id);
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  };

  it("has no parent glue for the root", () => {
    const detail = detailOf("1");
    expect(detail.parent_glue).toBeNull();
    expect(detail.node).toBe(tree.nodes["1"]);
    expect(detail.upstream.map((row) => row.node_id)).toEqual(["1.1", "1.2"]);
  });

  it("gives a child its parent's glue", () => {
    expect(detailOf("1.1").parent_glue).toBe("join them");
  });

  it("lists the upstream rows of a buildable node", () => {
    const detail = detailOf("1.2");
    expect(detail.upstream).toEqual([inventionRow(tree, statuses, "1.1.1")]);
  });

  it("has no upstream for a leaf", () => {
    expect(detailOf("1.1.2").upstream).toEqual([]);
  });

  it("refuses an unknown node", () => {
    const result = inventionDetail(tree, statuses, "toString");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.rule).toBe("unknown_node");
  });
});
