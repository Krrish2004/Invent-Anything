import { describe, expect, it } from "vitest";
import { admitBuild, upstreamClosure } from "./inventionBuildAdmission.js";
import type {
  InventionBuildFile,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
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
const node = (
  node_id: string,
  decision: InventionDecision | null,
  extra: Partial<InventionNode> = {},
): InventionNode => ({
  node_id,
  title: node_id,
  goal: "g",
  knowledge: decision === null ? null : knowledge,
  decision,
  build: null,
  ...extra,
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 5,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const file = (path: string, loc = 10): InventionBuildFile => ({
  path,
  sha256: "a".repeat(64),
  loc,
});
const split = (): InventionDecision => ({ kind: "split", glue: "g" });
const twoLeaves = (second: InventionDecision = buildable()): InventionLedger =>
  ledgerOf(node("1", split()), node("1.1", buildable()), node("1.2", second));
const rule = (result: { ok: boolean; error?: { rule: string } }) =>
  result.ok ? null : result.error?.rule;
const withPassingBuild = (
  ledger: InventionLedger,
  id: string,
): InventionLedger => {
  const target = ledger.nodes[id];
  if (target === undefined) throw new Error(`missing ${id}`);
  const build_id = ledger.revision + 1;
  return {
    ...ledger,
    revision: build_id,
    nodes: {
      ...ledger.nodes,
      [id]: {
        ...target,
        build: {
          build_id,
          passed: true,
          attempts: 1,
          files: [file("a.ts")],
          test_files: [file("a.test.ts")],
          loc: 10,
          test_command: ["npm", "test"],
          exit_code: 0,
          duration_ms: 3,
          upstream_build_ids: [],
        },
      },
    },
  };
};

describe("admitBuild", () => {
  it("refuses an unknown node", () => {
    expect(rule(admitBuild(twoLeaves(), "1.1.1"))).toBe("unknown_node");
  });
  it("refuses while decomposition is open and counts the open nodes", () => {
    const result = admitBuild(
      ledgerOf(node("1", split()), node("1.1", buildable()), node("1.2", null)),
      "1.1",
    );
    expect(rule(result)).toBe("decomposition_open");
    expect(!result.ok && result.error.message).toContain("1");
  });
  it("refuses atomic facts and blocked nodes", () => {
    const atomic: InventionDecision = {
      kind: "atomic_fact",
      statement: "s",
      sources: knowledge.sources,
    };
    const invariant: InventionDecision = {
      kind: "blocked",
      constraint: "c",
      unblock_condition: null,
      invariant: true,
    };
    expect(rule(admitBuild(twoLeaves(atomic), "1.2"))).toBe("not_buildable");
    expect(rule(admitBuild(twoLeaves(invariant), "1.2"))).toBe("not_buildable");
  });
  it("refuses a split with integration none and names the rule", () => {
    const ledger = ledgerOf(
      node("1", split()),
      node("1.1", buildable()),
      node("1.2", { kind: "split", glue: "g", integration: "none" }),
      node("1.2.1", buildable()),
      node("1.2.2", buildable()),
    );
    const result = admitBuild(ledger, "1.2");
    expect(rule(result)).toBe("not_buildable");
    expect(!result.ok && result.error.message).toContain(
      "has no integration tests",
    );
  });
  it("keeps decomposition open while a contingent constraint is unresolved", () => {
    const contingent: InventionDecision = {
      kind: "blocked",
      constraint: "c",
      unblock_condition: null,
    };
    const result = admitBuild(twoLeaves(contingent), "1.1");
    expect(rule(result)).toBe("decomposition_open");
    expect(!result.ok && result.error.message).toContain(
      "1 node(s) still need knowledge, a decision or resolution",
    );
  });
  it("refuses a waiting node and lists the incomplete upstream ids", () => {
    const result = admitBuild(twoLeaves(buildable(["1.1"])), "1.2");
    expect(rule(result)).toBe("upstream_incomplete");
    expect(!result.ok && result.error.message).toContain("1.1");
  });
  it("admits ready and complete nodes", () => {
    const ledger = twoLeaves();
    expect(admitBuild(ledger, "1.1").ok).toBe(true);
    const built = withPassingBuild(ledger, "1.1");
    expect(admitBuild(built, "1.1").ok).toBe(true);
  });
});

describe("upstreamClosure", () => {
  it("lists each upstream node once and excludes the node", () => {
    const ledger = twoLeaves(buildable(["1.1"]));
    expect(upstreamClosure(ledger, "1")).toEqual(["1.1", "1.2"]);
    expect(upstreamClosure(ledger, "1.2")).toEqual(["1.1"]);
    expect(upstreamClosure(ledger, "1.1")).toEqual([]);
  });
});
