import { describe, expect, it } from "vitest";
import { decideNode } from "./inventionDecision.js";
import type { InventionDecisionInput } from "./inventionDecision.js";
import { INVENTION_MAX_DEPTH, INVENTION_MAX_NODES } from "./inventionLedger.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const node = (
  id: string,
  extra: Partial<InventionNode> = {},
): InventionNode => ({
  node_id: id,
  title: `Title ${id}`,
  goal: `Goal ${id}`,
  knowledge,
  decision: null,
  build: null,
  ...extra,
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const split: InventionDecision = { kind: "split", glue: "g" };
const buildable = (dependsOn: string[]): InventionDecisionInput => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: dependsOn,
});
const splitInput = (titles: string[]): InventionDecisionInput => ({
  kind: "split",
  glue: "g",
  children: titles.map((title) => ({ title, goal: `goal of ${title}` })),
});
// Tree: 1 split into 1.1 (leaf) and 1.2 (split into 1.2.1, 1.2.2 leaves).
const tree = (): InventionLedger =>
  ledgerOf([
    node("1", { decision: split }),
    node("1.1"),
    node("1.2", { decision: split }),
    node("1.2.1"),
    node("1.2.2"),
  ]);

const refusal = (
  ledger: InventionLedger,
  id: string,
  input: InventionDecisionInput,
) => {
  const before = structuredClone(ledger);
  const result = decideNode(ledger, id, input);
  expect(ledger).toEqual(before);
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
};
const accepted = (
  ledger: InventionLedger,
  id: string,
  input: InventionDecisionInput,
) => {
  const result = decideNode(ledger, id, input);
  if (!result.ok) throw new Error(result.error.message);
  expect(inventionLedgerProblems(result.value)).toEqual([]);
  return result.value;
};

describe("decideNode refusals", () => {
  it("refuses an unknown node", () => {
    expect(refusal(tree(), "1.1.1", { kind: "reopen" }).rule).toBe(
      "unknown_node",
    );
  });
  it("refuses reopening an undecided node", () => {
    expect(refusal(tree(), "1.1", { kind: "reopen" }).rule).toBe("not_decided");
  });
  it("refuses reopening while a remaining node depends on the subtree", () => {
    const ledger = tree();
    ledger.nodes["1.1"] = node("1.1", {
      decision: buildable(["1.2.1"]) as InventionDecision,
    });
    const error = refusal(ledger, "1.2", { kind: "reopen" });
    expect(error.rule).toBe("dependents_exist");
    expect(error.message).toContain("1.1");
  });
  it("requires knowledge before any non-reopen decision", () => {
    const ledger = ledgerOf([node("1", { knowledge: null })]);
    expect(refusal(ledger, "1", splitInput(["a", "b"])).rule).toBe(
      "knowledge_required",
    );
  });
  it("refuses a second decision and says to reopen", () => {
    const error = refusal(tree(), "1.2", {
      kind: "blocked",
      constraint: "c",
      unblock_condition: null,
    });
    expect(error.rule).toBe("already_decided");
    expect(error.message).toContain("Reopen");
  });
  it.each([[["a"]], [["a", "b", "c"]], [[]]])(
    "refuses %j children",
    (titles) => {
      expect(refusal(tree(), "1.1", splitInput(titles)).rule).toBe(
        "binary_split",
      );
    },
  );
  it.each([
    [["Same", "  same "]],
    [["x", "Title   1.1"]],
    [["TITLE 1.1", "y"]],
  ])("refuses trivial split %j", (titles) => {
    expect(refusal(tree(), "1.1", splitInput(titles)).rule).toBe(
      "trivial_split",
    );
  });
  it("refuses a split at the depth limit", () => {
    const deep = `1${".1".repeat(INVENTION_MAX_DEPTH)}`;
    const deepLedger = ledgerOf([node(deep)]);
    expect(refusal(deepLedger, deep, splitInput(["a", "b"])).rule).toBe(
      "depth_limit",
    );
  });
  it("refuses a split that exceeds the node limit", () => {
    const filler = Array.from({ length: INVENTION_MAX_NODES - 1 }, (_, index) =>
      node(`filler-${index}`),
    );
    const ledger = ledgerOf([node("1"), ...filler]);
    expect(refusal(ledger, "1", splitInput(["a", "b"])).rule).toBe(
      "node_limit",
    );
  });
  it.each([
    ["a later node", ["1.2.2"], "1.1"],
    ["itself", ["1.1"], "1.1"],
    ["an ancestor", ["1.2"], "1.2.1"],
    ["a missing node", ["1.9"], "1.1"],
    ["a repeated node", ["1.1", "1.1"], "1.2.1"],
  ])("refuses a dependency on %s", (_label, dependsOn, id) => {
    const ledger = tree();
    ledger.nodes["1.2"] = node("1.2");
    expect(refusal(ledger, id, buildable(dependsOn)).rule).toBe(
      "invalid_dependency",
    );
  });
});

describe("decideNode acceptance", () => {
  it("splits into N.1 and N.2 with the given titles and goals", () => {
    const next = accepted(
      ledgerOf([node("1")]),
      "1",
      splitInput(["Left", "Right"]),
    );
    expect(next.revision).toBe(2);
    expect(next.nodes["1"]?.decision).toEqual(split);
    expect(next.nodes["1.1"]).toEqual({
      node_id: "1.1",
      title: "Left",
      goal: "goal of Left",
      knowledge: null,
      decision: null,
      build: null,
    });
    expect(next.nodes["1.2"]?.title).toBe("Right");
  });
  it("accepts a dependency on an earlier leaf", () => {
    const next = accepted(tree(), "1.2.1", buildable(["1.1"]));
    expect(next.nodes["1.2.1"]?.decision).toMatchObject({
      kind: "buildable",
      depends_on: ["1.1"],
    });
  });
  it("stores atomic_fact and blocked decisions", () => {
    const fact: InventionDecisionInput = {
      kind: "atomic_fact",
      statement: "s",
      sources: knowledge.sources,
    };
    expect(accepted(tree(), "1.1", fact).nodes["1.1"]?.decision).toEqual(fact);
    const blocked: InventionDecisionInput = {
      kind: "blocked",
      constraint: "c",
      unblock_condition: null,
    };
    expect(accepted(tree(), "1.1", blocked).nodes["1.1"]?.decision).toEqual(
      blocked,
    );
  });
  it("reopens a split, removes its subtree and allows a new decision", () => {
    const reopened = accepted(tree(), "1.2", { kind: "reopen" });
    expect(Object.keys(reopened.nodes).sort()).toEqual(["1", "1.1", "1.2"]);
    expect(reopened.nodes["1.2"]?.decision).toBeNull();
    expect(reopened.nodes["1.2"]?.build).toBeNull();
    const again = accepted(reopened, "1.2", splitInput(["p", "q"]));
    expect(again.nodes["1.2.2"]?.title).toBe("q");
  });
  it("reopens when only nodes inside the subtree depend on it", () => {
    const ledger = tree();
    ledger.nodes["1.2.2"] = node("1.2.2", {
      decision: buildable(["1.2.1"]) as InventionDecision,
    });
    expect(
      accepted(ledger, "1.2", { kind: "reopen" }).nodes["1.2.2"],
    ).toBeUndefined();
  });
});

describe("decideNode regroup", () => {
  const regroup: InventionDecisionInput = {
    kind: "regroup",
    title: "Front",
    goal: "front goal",
    glue: "fg",
    knowledge,
    second: { title: "Back", goal: "back goal" },
  };
  it("regroups a decided split node", () => {
    const next = accepted(tree(), "1.2", regroup);
    expect(next.nodes["1.2.1"]?.decision).toEqual({
      kind: "split",
      glue: "fg",
    });
    expect(Object.hasOwn(next.nodes, "1.2.1.1")).toBe(true);
    expect(Object.hasOwn(next.nodes, "1.2.1.2")).toBe(true);
    expect(next.nodes["1.2.2"]?.knowledge).toBeNull();
  });
  it("refuses a node that is not split", () => {
    expect(refusal(tree(), "1.1", regroup).rule).toBe("not_regroupable");
  });
});

describe("decideNode swap", () => {
  it("swaps two subtrees without needing knowledge or an open decision", () => {
    const result = decideNode(tree(), "1.1", { kind: "swap", with: "1.2" });
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value.nodes["1.1.1"]?.title).toBe("Title 1.2.1");
  });

  it("refuses unknown and nested targets", () => {
    const rule = (id: string, other: string) => {
      const result = decideNode(tree(), id, { kind: "swap", with: other });
      return result.ok ? null : result.error.rule;
    };
    expect(rule("1.1", "1.7")).toBe("unknown_node");
    expect(rule("1.2", "1.2.1")).toBe("not_swappable");
  });
});

describe("decideNode integration", () => {
  const set = (id: string, integration: "none" | "tests") =>
    decideNode(tree(), id, { kind: "integration", integration });

  it("sets the field on a decided split and keeps knowledge and children", () => {
    const result = set("1.2", "none");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.nodes["1.2"]?.decision).toEqual({
      kind: "split",
      glue: "g",
      integration: "none",
    });
    expect(result.value.nodes["1.2"]?.knowledge).toEqual(knowledge);
    expect(Object.hasOwn(result.value.nodes, "1.2.1")).toBe(true);
    const back = decideNode(result.value, "1.2", {
      kind: "integration",
      integration: "tests",
    });
    expect(back.ok && back.value.nodes["1.2"]?.decision).toMatchObject({
      integration: "tests",
    });
  });

  it("stores a copy of a given test_command on the split", () => {
    const command = ["node", "--test", "test/whole.test.mjs"];
    const next = accepted(tree(), "1.2", {
      kind: "integration",
      integration: "tests",
      test_command: command,
    });
    const decision = next.nodes["1.2"]?.decision;
    expect(decision).toStrictEqual({
      kind: "split",
      glue: "g",
      integration: "tests",
      test_command: command,
    });
    const stored = decision?.kind === "split" ? decision.test_command : null;
    expect(stored).not.toBe(command);
    expect(next.revision).toBe(2);
  });

  it("replaces the split's test_command with a given one", () => {
    const ledger = tree();
    ledger.nodes["1.2"] = node("1.2", {
      decision: { kind: "split", glue: "g", test_command: ["npm", "test"] },
    });
    const next = accepted(ledger, "1.2", {
      kind: "integration",
      integration: "tests",
      test_command: ["make", "boot", "TEST=whole"],
    });
    expect(next.nodes["1.2"]?.decision).toStrictEqual({
      kind: "split",
      glue: "g",
      integration: "tests",
      test_command: ["make", "boot", "TEST=whole"],
    });
  });

  it("leaves the split's test_command alone when the decision gives none", () => {
    const ledger = tree();
    ledger.nodes["1.2"] = node("1.2", {
      decision: { kind: "split", glue: "g", test_command: ["npm", "test"] },
    });
    const kept = accepted(ledger, "1.2", {
      kind: "integration",
      integration: "tests",
    });
    expect(kept.nodes["1.2"]?.decision).toStrictEqual({
      kind: "split",
      glue: "g",
      integration: "tests",
      test_command: ["npm", "test"],
    });
    // A decision logged before the field existed adds no test_command key.
    const plain = accepted(tree(), "1.2", {
      kind: "integration",
      integration: "tests",
    });
    expect(plain.nodes["1.2"]?.decision).toStrictEqual({
      kind: "split",
      glue: "g",
      integration: "tests",
    });
  });

  it("refuses a node that is not a split", () => {
    const result = set("1.1", "none");
    expect(!result.ok && result.error.rule).toBe("not_decided");
    const withCommand = refusal(tree(), "1.1", {
      kind: "integration",
      integration: "tests",
      test_command: ["npm", "test"],
    });
    expect(withCommand.rule).toBe("not_decided");
    expect(withCommand.message).toBe(
      "Node 1.1 is not a split, so it has no integration to set.",
    );
  });

  it("lets a split decision carry integration", () => {
    const result = decideNode(ledgerOf([node("1")]), "1", {
      ...splitInput(["A", "B"]),
      integration: "none",
    } as InventionDecisionInput);
    expect(result.ok && result.value.nodes["1"]?.decision).toMatchObject({
      integration: "none",
    });
  });
});

describe("decideNode integration on a built split", () => {
  const ran = ["npm", "test", "test/a.test.mjs"];
  const build: InventionBuild = {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [],
    test_files: [],
    loc: 0,
    test_command: ran,
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [null, null],
  };
  /** Split 1.2 of the tree after an integration decision on it, built before with `ran`. */
  const decided = (
    integration: "none" | "tests",
    test_command?: string[],
  ): InventionNode | undefined => {
    const ledger = tree();
    ledger.nodes["1.2"] = node("1.2", { decision: split, build });
    return accepted(ledger, "1.2", {
      kind: "integration",
      integration,
      ...(test_command !== undefined && { test_command }),
    }).nodes["1.2"];
  };

  it("drops a build that ran another command than the given one", () => {
    const whole = ["node", "--test", "test/whole.test.mjs"];
    const next = decided("tests", whole);
    expect(next?.build).toBeNull();
    expect(next?.decision).toStrictEqual({
      kind: "split",
      glue: "g",
      integration: "tests",
      test_command: whole,
    });
    // A shorter and a longer command are other commands too.
    expect(decided("tests", ["npm", "test"])?.build).toBeNull();
    expect(decided("tests", [...ran, "test/b.test.mjs"])?.build).toBeNull();
    expect(decided("none", whole)?.build).toBeNull();
  });

  it("keeps the build when the given command is the one it ran", () => {
    const next = decided("tests", [...ran]);
    expect(next?.build).toEqual(build);
    expect(next?.decision).toMatchObject({ test_command: ran });
  });

  it("keeps the build when the decision gives no command", () => {
    // How a decision logged before the field existed replays.
    for (const integration of ["none", "tests"] as const) {
      const next = decided(integration);
      expect(next?.build).toEqual(build);
      expect(next?.decision).toStrictEqual({
        kind: "split",
        glue: "g",
        integration,
      });
    }
  });
});
