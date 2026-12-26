import { describe, expect, it } from "vitest";
import { INVENTION_MAX_DEPTH, INVENTION_MAX_NODES } from "./inventionLedger.js";
import type {
  InventionBuild,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import { regroupNode } from "./inventionRegroup.js";
import type { InventionRegroupInput } from "./inventionRegroup.js";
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
  goal: `Goal ${id}`,
  knowledge,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 10,
    depends_on: deps,
  },
  build: build(buildId),
});
const splitOf = (
  id: string,
  buildId: number | null,
  upstream: number[],
): InventionNode => ({
  ...leaf(id, 1),
  decision: { kind: "split", glue: "g" },
  build: buildId === null ? null : build(buildId, upstream),
});
const ledgerOf = (nodes: InventionNode[], revision = 9): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const input = (
  extra: Partial<InventionRegroupInput> = {},
): InventionRegroupInput => ({
  kind: "regroup",
  title: "Front half",
  goal: "front goal",
  glue: "front glue",
  knowledge,
  second: { title: "Back half", goal: "back goal" },
  ...extra,
});
// 1 -> 1.1 (split of built 1.1.1, 1.1.2, itself built), 1.2 (built, depends on 1.1.1)
const tree = (): InventionLedger =>
  ledgerOf([
    splitOf("1", 4, [3, 4]),
    splitOf("1.1", 3, [1, 2]),
    leaf("1.1.1", 1),
    leaf("1.1.2", 2),
    { ...leaf("1.2", 4, ["1.1.1"]), build: build(4, [1]) },
  ]);
const run = (
  ledger: InventionLedger,
  id: string,
  extra?: Partial<InventionRegroupInput>,
) => regroupNode(ledger, ledger.nodes[id] as InventionNode, input(extra));
const refusal = (
  ledger: InventionLedger,
  id: string,
  extra?: Partial<InventionRegroupInput>,
) => {
  const result = run(ledger, id, extra);
  if (result.ok) throw new Error("expected a refusal");
  return result.error.rule;
};
const accepted = (ledger: InventionLedger, id: string) => {
  const before = structuredClone(ledger);
  const result = run(ledger, id);
  if (!result.ok) throw new Error(result.error.message);
  expect(ledger).toEqual(before);
  expect(inventionLedgerProblems(result.value)).toEqual([]);
  return result.value;
};

describe("regroupNode rules", () => {
  it("refuses a node that is not split", () => {
    expect(refusal(tree(), "1.2")).toBe("not_regroupable");
    const undecided = ledgerOf([
      { ...leaf("1", 1), decision: null, build: null },
    ]);
    expect(refusal(undecided, "1")).toBe("not_regroupable");
  });
  it.each([
    [
      "equal to each other",
      { title: " Same  Name ", second: { title: "same name", goal: "g" } },
    ],
    ["equal to the node title", { title: "TITLE   1.1" }],
    [
      "second equal to the node title",
      { second: { title: "title 1.1", goal: "g" } },
    ],
  ])("refuses titles %s", (_label, extra) => {
    expect(refusal(tree(), "1.1", extra)).toBe("trivial_split");
  });
  it("refuses a subtree that would exceed the depth limit", () => {
    const id = Array(INVENTION_MAX_DEPTH).fill("1").join(".");
    const ledger = ledgerOf([
      splitOf(id, null, []),
      leaf(`${id}.1`, 1),
      leaf(`${id}.2`, 2),
    ]);
    expect(refusal(ledger, id)).toBe("depth_limit");
  });
  it("allows a subtree that ends exactly at the depth limit", () => {
    const id = Array(INVENTION_MAX_DEPTH - 1)
      .fill("1")
      .join(".");
    const ledger = ledgerOf([
      splitOf(id, null, []),
      leaf(`${id}.1`, 1),
      leaf(`${id}.2`, 2),
    ]);
    expect(run(ledger, id).ok).toBe(true);
  });
  it("refuses when two more nodes would exceed the node limit", () => {
    const base = tree();
    const filler = Array.from({ length: INVENTION_MAX_NODES - 2 - 5 }, (_, i) =>
      leaf(`x${i}`, 1),
    );
    expect(
      run(ledgerOf([...Object.values(base.nodes), ...filler]), "1.1").ok,
    ).toBe(true);
    const full = ledgerOf([
      ...Object.values(base.nodes),
      ...filler,
      leaf("y", 1),
    ]);
    expect(refusal(full, "1.1")).toBe("node_limit");
  });
});

describe("regroupNode result", () => {
  it("keeps built children built and complete", () => {
    const next = accepted(tree(), "1.1");
    expect(next.nodes["1.1.1.1"]?.build).toEqual(build(1));
    expect(next.nodes["1.1.1.2"]?.build).toEqual(build(2));
    const statuses = inventionStatuses(next);
    expect(statuses.get("1.1.1.1")).toBe("complete");
    expect(statuses.get("1.1.1.2")).toBe("complete");
    expect(statuses.get("1.2")).toBe("complete");
  });
  it("makes the new first child ready and the second need knowledge", () => {
    const next = accepted(tree(), "1.1");
    expect(next.nodes["1.1.1"]).toEqual({
      node_id: "1.1.1",
      title: "Front half",
      goal: "front goal",
      knowledge,
      decision: { kind: "split", glue: "front glue" },
      build: null,
    });
    expect(next.nodes["1.1.2"]).toEqual({
      node_id: "1.1.2",
      title: "Back half",
      goal: "back goal",
      knowledge: null,
      decision: null,
      build: null,
    });
    const statuses = inventionStatuses(next);
    expect(statuses.get("1.1.1")).toBe("ready_to_build");
    expect(statuses.get("1.1.2")).toBe("needs_knowledge");
    expect(statuses.get("1.1")).toBe("waiting");
  });
  it("clears the node's build, keeps its decision, and revises once", () => {
    const next = accepted(tree(), "1.1");
    expect(next.nodes["1.1"]?.build).toBeNull();
    expect(next.nodes["1.1"]?.decision).toEqual({ kind: "split", glue: "g" });
    expect(next.revision).toBe(10);
  });
  it("rewrites an outside dependency into the moved subtree", () => {
    const next = accepted(tree(), "1.1");
    const dependent = next.nodes["1.2"]?.decision;
    expect(dependent?.kind === "buildable" && dependent.depends_on).toEqual([
      "1.1.1.1",
    ]);
    expect(Object.hasOwn(next.nodes, "1.1.1.1")).toBe(true);
  });
  it("moves deep descendants down one level", () => {
    const ledger = ledgerOf([
      splitOf("1", null, []),
      splitOf("1.1", null, []),
      leaf("1.1.1", 1),
      leaf("1.1.2", 2),
      leaf("1.2", 3),
    ]);
    const next = accepted(ledger, "1");
    expect(Object.keys(next.nodes).sort()).toEqual(
      ["1", "1.1", "1.1.1", "1.1.1.1", "1.1.1.2", "1.1.2", "1.2"].sort(),
    );
    expect(next.nodes["1.1.1.1"]?.title).toBe("Title 1.1.1");
  });
});
