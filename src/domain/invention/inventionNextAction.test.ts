import { describe, expect, it } from "vitest";
import type {
  InventionBuild,
  InventionDecision,
  InventionKnowledge,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  INVENTION_ACTIONS,
  buildFrontier,
  nextInventionAction,
} from "./inventionNextAction.js";
import { inventionStatuses } from "./inventionStatus.js";

const knowledge: InventionKnowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed", reference: "docs" }],
};

const buildable = (depends_on: string[] = []): InventionDecision => ({
  kind: "buildable",
  interface: "f()",
  approach: "plain",
  test_plan: "unit",
  estimated_loc: 10,
  depends_on,
});

const passing = (
  build_id: number,
  upstream_build_ids: number[] = [],
): InventionBuild => ({
  build_id,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 10,
  test_command: ["test"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids,
});

const node = (
  node_id: string,
  parts: Partial<InventionNode> = {},
): InventionNode => ({
  node_id,
  title: `title ${node_id}`,
  goal: `goal ${node_id}`,
  knowledge,
  decision: null,
  build: null,
  ...parts,
});

const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

const split: InventionDecision = { kind: "split", glue: "join" };

const act = (ledger: InventionLedger) =>
  nextInventionAction(ledger, inventionStatuses(ledger));
const frontier = (ledger: InventionLedger) =>
  buildFrontier(ledger, inventionStatuses(ledger));

const closedLeaves = (
  firstDepends: string[] = [],
  secondDepends: string[] = [],
) =>
  ledgerOf(
    node("1", { decision: split }),
    node("1.1", { decision: buildable(firstDepends) }),
    node("1.2", { decision: buildable(secondDepends) }),
  );

describe("nextInventionAction", () => {
  it("lists the seven actions in order", () => {
    expect(INVENTION_ACTIONS).toEqual([
      "record_knowledge",
      "decide",
      "build",
      "rebuild",
      "resolve_blocked",
      "bounded",
      "complete",
    ]);
  });

  it("asks a fresh root for knowledge", () => {
    const result = act(ledgerOf(node("1", { knowledge: null })));
    expect(result).toEqual({
      action: "record_knowledge",
      node_id: "1",
      title: "title 1",
      goal: "goal 1",
      guidance:
        "Gather what is known about this node, then call record_invention_knowledge with what it is, what it does and how it works or will be built, or call gather_invention_knowledge with a target or an exported evidence bundle to draft it from REA evidence. Cite every source and mark it observed, derived or inferred.",
    });
  });

  it("asks a root with knowledge for a decision", () => {
    const result = act(ledgerOf(node("1")));
    expect(result.action).toBe("decide");
    expect(result.node_id).toBe("1");
    expect(result.guidance).toBe(
      "Call decide_invention_node. Split the node into exactly two smaller parts and state the glue that joins them, or stop: atomic_fact when it already exists or is already true, buildable when one class or algorithm within 120 non-blank lines realizes it, blocked when a named constraint forbids it. To make room under a split node without losing its built children, use kind regroup.",
    );
  });

  it("asks for the first child's knowledge before the second's", () => {
    const ledger = ledgerOf(
      node("1", { decision: split }),
      node("1.1", { knowledge: null }),
      node("1.2", { knowledge: null }),
    );
    expect(act(ledger).node_id).toBe("1.1");
    expect(act(ledger).action).toBe("record_knowledge");
    expect(frontier(ledger)).toEqual([]);
  });

  it("builds the first leaf once decomposition is closed", () => {
    const ledger = closedLeaves();
    const result = act(ledger);
    expect(result.action).toBe("build");
    expect(result.node_id).toBe("1.1");
    expect(result.guidance).toBe(
      "Get this node's contract with inspect_invention view brief, build it test-first, then call submit_invention_build with require_red: true. A buildable leaf is one unit aiming at 120 non-blank lines; a built file may spill up to 240. With several builders, each calls claim_invention_node first and passes the same agent to submit_invention_build. A split node is the glue that joins its two children, with a test over them together.",
    );
    expect(frontier(ledger)).toEqual(["1.1", "1.2"]);
  });

  it("omits a leaf whose dependency is unbuilt", () => {
    const ledger = closedLeaves([], ["1.1"]);
    expect(frontier(ledger)).toEqual(["1.1"]);
  });

  it("reports a fully built tree as complete on the root", () => {
    const ledger = ledgerOf(
      node("1", { decision: split, build: passing(3, [1, 2]) }),
      node("1.1", { decision: buildable(), build: passing(1) }),
      node("1.2", { decision: buildable(), build: passing(2) }),
    );
    const result = act(ledger);
    expect(result.action).toBe("complete");
    expect(result.node_id).toBe("1");
    expect(result.guidance).toBe(
      "Every node is built and verified. The invention is complete.",
    );
    expect(frontier(ledger)).toEqual([]);
  });
});

describe("nextInventionAction constraints", () => {
  it("asks to resolve a contingent blocked leaf as a new root", () => {
    const ledger = ledgerOf(
      node("1", { decision: split }),
      node("1.1", { decision: buildable(), build: passing(1) }),
      node("1.2", {
        decision: { kind: "blocked", constraint: "c", unblock_condition: null },
      }),
    );
    const result = act(ledger);
    expect(result.action).toBe("resolve_blocked");
    expect(result.node_id).toBe("1.2");
    expect(result.goal).toBe("goal 1.2");
    expect(result.guidance).toBe(
      "This constraint is a new root, not an end. Reopen this node with decide_invention_node, then decompose lifting the constraint exactly like the root: knowledge first, then split into two parts until every leaf is buildable or an atomic fact. Mark it blocked with invariant: true only when a law forbids it.",
    );
  });

  it("resolves a contingent node only after knowledge and decision nodes", () => {
    const contingent: InventionDecision = {
      kind: "blocked",
      constraint: "c",
      unblock_condition: null,
    };
    const ledger = ledgerOf(
      node("1", { decision: split }),
      node("1.1", { decision: contingent }),
      node("1.2", { decision: null }),
    );
    expect(act(ledger).action).toBe("decide");
    expect(act(ledger).node_id).toBe("1.2");
    expect(frontier(ledger)).toEqual([]);
  });

  it("resolves a contingent node before building ready leaves", () => {
    const ledger = ledgerOf(
      node("1", { decision: split }),
      node("1.1", { decision: buildable() }),
      node("1.2", {
        decision: { kind: "blocked", constraint: "c", unblock_condition: null },
      }),
    );
    expect(act(ledger).action).toBe("resolve_blocked");
    expect(act(ledger).node_id).toBe("1.2");
  });

  it("reports an invariant blocked node as bounded with its best achievable", () => {
    const ledger = ledgerOf(
      node("1", { decision: split }),
      node("1.1", { decision: buildable(), build: passing(1) }),
      node("1.2", {
        decision: {
          kind: "blocked",
          constraint: "speed of light",
          unblock_condition: null,
          invariant: true,
          best_achievable: "a 1 ms round trip",
        },
      }),
    );
    const result = act(ledger);
    expect(result.action).toBe("bounded");
    expect(result.node_id).toBe("1.2");
    expect(result.guidance).toBe(
      "A law bounds this invention: speed of light. The best achievable is a 1 ms round trip. Reopen the affected ancestor and aim its goal at what is achievable.",
    );
  });

  it("states that the best achievable is unstated when it is absent", () => {
    const ledger = ledgerOf(
      node("1", {
        decision: {
          kind: "blocked",
          constraint: "law",
          unblock_condition: null,
          invariant: true,
        },
      }),
    );
    const result = act(ledger);
    expect(result.action).toBe("bounded");
    expect(result.node_id).toBe("1");
    expect(result.guidance).toContain("The best achievable is not stated.");
  });

  it("falls back to resolve_blocked on the root when no rule matches", () => {
    const result = act(ledgerOf(node("1", { decision: split })));
    expect(result.action).toBe("resolve_blocked");
    expect(result.node_id).toBe("1");
  });

  it("does not change its arguments", () => {
    const ledger = closedLeaves();
    const before = JSON.stringify(ledger);
    act(ledger);
    expect(JSON.stringify(ledger)).toBe(before);
  });
});

describe("stale nodes", () => {
  const builtTree = () =>
    ledgerOf(
      node("1", { decision: split, build: passing(3, [1, 2]) }),
      node("1.1", { decision: buildable(), build: passing(1) }),
      node("1.2", { decision: buildable(["1.1"]), build: passing(2, [1]) }),
    );
  const stale = (ledger: InventionLedger, ...ids: string[]) =>
    inventionStatuses(ledger, new Set(ids));

  it("lists the rebuild action", () => {
    expect(INVENTION_ACTIONS).toContain("rebuild");
  });

  it("asks to rebuild the stale node whose upstream is complete", () => {
    const ledger = builtTree();
    const statuses = stale(ledger, "1.1");
    const result = nextInventionAction(ledger, statuses);
    expect(result.action).toBe("rebuild");
    expect(result.node_id).toBe("1.1");
    expect(result.guidance).toBe(
      "This node's files changed since its build; rebuild it with submit_invention_build.",
    );
    expect(buildFrontier(ledger, statuses)).toEqual(["1.1"]);
  });

  it("leaves a stale node with a stale upstream out of the frontier", () => {
    const ledger = builtTree();
    expect(buildFrontier(ledger, stale(ledger, "1.1", "1.2"))).toEqual(["1.1"]);
  });

  it("still builds an unbuilt ready node with the build action", () => {
    const ledger = closedLeaves();
    expect(nextInventionAction(ledger, stale(ledger)).action).toBe("build");
  });
});
