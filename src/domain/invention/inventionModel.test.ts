import { describe, expect, it } from "vitest";
import { INVENTION_MAX_NODES } from "./inventionLedger.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  findNode,
  inventionLedgerProblems,
  reviseLedger,
  violation,
} from "./inventionModel.js";

const node = (
  id: string,
  decision: InventionDecision | null = null,
  build: InventionBuild | null = null,
): InventionNode => ({
  node_id: id,
  title: `t${id}`,
  goal: `g${id}`,
  knowledge: null,
  decision,
  build,
});
const split: InventionDecision = { kind: "split", glue: "glue" };
const buildable = (depends_on: string[]): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
});
const build = (build_id: number): InventionBuild => ({
  build_id,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 0,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 0,
  upstream_build_ids: [],
});
const ledgerOf = (nodes: InventionNode[], revision = 1): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
const sound = (): InventionNode[] => [
  node("1", split),
  node("1.1", buildable([])),
  node("1.2", buildable(["1.1"])),
];

describe("violation", () => {
  it("wraps a failed result", () => {
    expect(violation("unknown_node", "1.1", "m")).toEqual({
      ok: false,
      error: { rule: "unknown_node", node_id: "1.1", message: "m" },
    });
  });
});

describe("findNode", () => {
  it("finds a present node", () => {
    const result = findNode(ledgerOf(sound()), "1.1");
    expect(result.ok && result.value.node_id).toBe("1.1");
  });
  it("misses an absent node and inherited keys", () => {
    for (const id of ["1.2.1", "toString"]) {
      const result = findNode(ledgerOf(sound()), id);
      expect(!result.ok && result.error.rule).toBe("unknown_node");
      expect(!result.ok && result.error.node_id).toBe(id);
    }
  });
});

describe("reviseLedger", () => {
  it("leaves its input untouched and bumps the revision", () => {
    const before = ledgerOf(sound());
    const snapshot = structuredClone(before);
    const after = reviseLedger(before, [node("1.3")], ["1.1"]);
    expect(before).toEqual(snapshot);
    expect(after.revision).toBe(2);
    expect(after.nodes).not.toBe(before.nodes);
  });
  it("adds, replaces and removes", () => {
    const replaced = { ...node("1.2", split), title: "new" };
    const after = reviseLedger(
      ledgerOf(sound()),
      [node("1.3"), replaced],
      ["1.1"],
    );
    expect(Object.keys(after.nodes).sort()).toEqual(["1", "1.2", "1.3"]);
    expect(after.nodes["1.2"]?.title).toBe("new");
  });
  it("defaults to removing nothing", () => {
    expect(Object.keys(reviseLedger(ledgerOf(sound()), []).nodes)).toHaveLength(
      3,
    );
  });
});

describe("inventionLedgerProblems", () => {
  const problemsFor = (nodes: InventionNode[], revision = 1) =>
    inventionLedgerProblems(ledgerOf(nodes, revision));

  it("accepts a sound ledger", () => {
    expect(problemsFor(sound())).toEqual([]);
  });
  it("reports a missing root", () => {
    expect(problemsFor([node("1.1")]).join("\n")).toContain("1");
    expect(problemsFor([])).not.toEqual([]);
  });
  it("reports a key that differs from node_id", () => {
    const ledger = ledgerOf(sound());
    const skewed = {
      ...ledger,
      nodes: { ...ledger.nodes, "1.2": node("1.1") },
    };
    expect(inventionLedgerProblems(skewed).join("\n")).toContain("1.2");
  });
  it("reports a missing or undecided parent", () => {
    expect(problemsFor([node("1", split), node("1.1.1")]).join("\n")).toContain(
      "1.1.1",
    );
    const undecided = problemsFor([node("1"), node("1.1")]);
    expect(undecided.some((p) => p.includes("1.1"))).toBe(true);
  });
  it("reports a parent decided other than split", () => {
    const nodes = [node("1", buildable([])), node("1.1")];
    expect(problemsFor(nodes).some((p) => p.includes("1.1"))).toBe(true);
  });
  it("reports a split node lacking a child", () => {
    const problems = problemsFor([node("1", split), node("1.1")]);
    expect(problems.some((p) => p.includes("1.2"))).toBe(true);
  });
  it("reports too many nodes", () => {
    const many = ledgerOf(sound());
    const nodes: Record<string, InventionNode> = { ...many.nodes };
    for (let i = 0; i <= INVENTION_MAX_NODES; i += 1)
      nodes[`x${i}`] = node(`x${i}`);
    expect(inventionLedgerProblems({ ...many, nodes }).length).toBeGreaterThan(
      0,
    );
  });
  it("reports a dependency that does not exist", () => {
    const nodes = [
      node("1", split),
      node("1.1", buildable(["1.9"])),
      node("1.2"),
    ];
    expect(problemsFor(nodes).some((p) => p.includes("1.1"))).toBe(true);
  });
  it("reports a dependency that does not precede its node", () => {
    const later = [
      node("1", split),
      node("1.1", buildable(["1.2"])),
      node("1.2"),
    ];
    expect(problemsFor(later).some((p) => p.includes("1.1"))).toBe(true);
    const ancestor = [node("1", buildable(["1"]))];
    expect(problemsFor(ancestor).some((p) => p.includes("1"))).toBe(true);
  });
  it("checks the dependencies of a split node", () => {
    const withDeps = (deps: string[]): InventionDecision =>
      ({ ...split, depends_on: deps }) as InventionDecision;
    const nodes = (deps: string[]) => [
      node("1", withDeps([])),
      node("1.1", buildable([])),
      node("1.2", withDeps(deps)),
      node("1.2.1"),
      node("1.2.2"),
    ];
    expect(problemsFor(nodes(["1.1"]))).toEqual([]);
    expect(problemsFor(nodes(["1.9"])).some((p) => p.includes("1.2"))).toBe(
      true,
    );
    expect(
      problemsFor(nodes(["1.2"])).some((p) => p.includes("not earlier")),
    ).toBe(true);
  });
  it("reports a build id above the revision", () => {
    const nodes = [node("1", buildable([]), build(3))];
    expect(problemsFor(nodes, 2).some((p) => p.includes("1"))).toBe(true);
    expect(problemsFor(nodes, 3)).toEqual([]);
  });
});
