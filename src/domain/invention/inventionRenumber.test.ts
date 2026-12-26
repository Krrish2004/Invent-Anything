import { describe, expect, it } from "vitest";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { pushDownChildren, pushDownId } from "./inventionRenumber.js";

const node = (
  id: string,
  decision: InventionDecision | null = null,
): InventionNode => ({
  node_id: id,
  title: `t${id}`,
  goal: `g${id}`,
  knowledge: null,
  decision,
  build: null,
});

const buildable = (dependsOn: string[]): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "p",
  estimated_loc: 10,
  depends_on: dependsOn,
});

const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 7,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});

describe("pushDownId", () => {
  it("maps children and deep descendants one level down", () => {
    expect(pushDownId("1", "1.1")).toBe("1.1.1");
    expect(pushDownId("1", "1.2")).toBe("1.1.2");
    expect(pushDownId("1", "1.2.1.2")).toBe("1.1.2.1.2");
    expect(pushDownId("1.2", "1.2.1.1")).toBe("1.2.1.1.1");
  });

  it("leaves the node itself and outsiders alone", () => {
    expect(pushDownId("1.2", "1.2")).toBe("1.2");
    expect(pushDownId("1.2", "1")).toBe("1");
    expect(pushDownId("1.2", "1.1.1")).toBe("1.1.1");
    expect(pushDownId("1.1", "1.12")).toBe("1.12");
  });
});

describe("pushDownChildren", () => {
  const ledger = ledgerOf([
    node("1", { kind: "split", glue: "g", depends_on: ["1.1.1", "1.2.2"] }),
    node("1.1", { kind: "split", glue: "g" }),
    node("1.1.1", buildable([])),
    node("1.1.2", buildable(["1.1.1"])),
    node("1.2", { kind: "split", glue: "g", depends_on: ["1.1.2"] }),
    node("1.2.1", buildable(["1.1.1", "1.2.2"])),
    node("1.2.2", buildable([])),
  ]);

  it("moves subtree nodes and updates their ids", () => {
    const out = pushDownChildren(ledger, "1");
    expect(Object.keys(out.nodes).sort()).toEqual(
      [
        "1",
        "1.1.1",
        "1.1.1.1",
        "1.1.1.2",
        "1.1.2",
        "1.1.2.1",
        "1.1.2.2",
      ].sort(),
    );
    for (const [key, value] of Object.entries(out.nodes)) {
      expect(value.node_id).toBe(key);
    }
    expect(out.nodes["1.1.2.1"]?.title).toBe("t1.2.1");
    expect(out.nodes["1.1.1.2"]?.title).toBe("t1.1.2");
  });

  it("rewrites depends_on on buildable and split decisions", () => {
    const out = pushDownChildren(ledger, "1");
    expect(out.nodes["1.1.1.2"]?.decision).toMatchObject({
      depends_on: ["1.1.1.1"],
    });
    expect(out.nodes["1.1.2.1"]?.decision).toMatchObject({
      depends_on: ["1.1.1.1", "1.1.2.2"],
    });
    expect(out.nodes["1.1.2"]?.decision).toMatchObject({
      depends_on: ["1.1.1.2"],
    });
    expect(out.nodes["1"]?.decision).toMatchObject({
      depends_on: ["1.1.1.1", "1.1.2.2"],
    });
  });

  it("keeps split decisions without depends_on absent", () => {
    const out = pushDownChildren(ledger, "1");
    expect(out.nodes["1.1.1"]?.decision).toEqual({ kind: "split", glue: "g" });
  });

  it("leaves outside nodes untouched and rewrites their dependencies", () => {
    const wide = ledgerOf([
      node("1", { kind: "split", glue: "g" }),
      node("1.1", { kind: "split", glue: "g" }),
      node("1.1.1", buildable(["1.2.1"])),
      node("1.1.2", buildable([])),
      node("1.2", { kind: "split", glue: "g" }),
      node("1.2.1", buildable(["1.1.2", "1.1"])),
      node("1.2.2", buildable([])),
    ]);
    const out = pushDownChildren(wide, "1.2");
    expect(out.nodes["1.1.1"]?.decision).toMatchObject({
      depends_on: ["1.2.1.1"],
    });
    expect(out.nodes["1.1"]).toBe(wide.nodes["1.1"]);
    expect(out.nodes["1.2"]).toBe(wide.nodes["1.2"]);
    expect(out.nodes["1.2.1.1"]?.decision).toMatchObject({
      depends_on: ["1.1.2", "1.1"],
    });
  });

  it("keeps revision and builds, and does not mutate the input", () => {
    const build = {
      build_id: 1,
      passed: true,
      attempts: 1,
      files: [],
      test_files: [],
      loc: 0,
      test_command: ["x"],
      exit_code: 0,
      duration_ms: 1,
      upstream_build_ids: [],
    };
    const built = ledgerOf([
      node("1", { kind: "split", glue: "g" }),
      { ...node("1.1", buildable([])), build },
      node("1.2", buildable([])),
    ]);
    const snapshot = structuredClone(built);
    const out = pushDownChildren(built, "1");
    expect(built).toEqual(snapshot);
    expect(out.revision).toBe(7);
    expect(out.nodes["1.1.1"]?.build).toEqual(build);
    expect(out.nodes["1.1"]).toBeUndefined();
  });

  it("returns an equal ledger when the node has no children", () => {
    const leaf = ledgerOf([node("1", buildable([]))]);
    expect(pushDownChildren(leaf, "1")).toEqual(leaf);
  });
});
