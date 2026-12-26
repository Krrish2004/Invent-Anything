import { describe, expect, it } from "vitest";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";
import { inventionPhase, inventionProgress } from "./inventionProgress.js";

const source = { basis: "observed", reference: "test" } as const;
const knowledge = { what_it_is: "a", what_it_does: "b", sources: [source] };
const split: InventionDecision = { kind: "split", glue: "glue" };
const fact: InventionDecision = {
  kind: "atomic_fact",
  statement: "s",
  sources: [source],
};
const buildable = (estimatedLoc: number): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: estimatedLoc,
  depends_on: [],
});
const blocked: InventionDecision = {
  kind: "blocked",
  constraint: "c",
  unblock_condition: null,
  invariant: true,
};
const contingent: InventionDecision = {
  kind: "blocked",
  constraint: "c",
  unblock_condition: null,
};

const build = (
  id: number,
  loc: number,
  upstream: (number | null)[] = [],
): InventionBuild => ({
  build_id: id,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc,
  test_command: ["test"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: upstream,
});

const node = (
  id: string,
  decision: InventionDecision | null,
  built: InventionBuild | null = null,
): InventionNode => ({
  node_id: id,
  title: `node ${id}`,
  goal: "goal",
  knowledge: decision === null ? null : knowledge,
  decision,
  build: built,
});

const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

const measure = (ledger: InventionLedger) => {
  const statuses = inventionStatuses(ledger);
  return {
    phase: inventionPhase(ledger, statuses),
    progress: inventionProgress(ledger, statuses),
  };
};

describe("inventionPhase", () => {
  it("is decomposing for a fresh ledger", () => {
    expect(measure(ledgerOf(node("1", null))).phase).toBe("decomposing");
  });

  it("is complete when a three-node tree is fully built", () => {
    const ledger = ledgerOf(
      node("1", split, build(3, 30, [1, 2])),
      node("1.1", buildable(10), build(1, 10)),
      node("1.2", buildable(20), build(2, 20)),
    );
    const { phase, progress } = measure(ledger);
    expect(phase).toBe("complete");
    expect(progress.built_loc).toBe(60);
  });

  it("is blocked when the only open leaf is blocked", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", blocked),
      node("1.2", fact),
    );
    expect(measure(ledger).phase).toBe("blocked");
  });

  it("is decomposing while a contingent constraint is unresolved", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", contingent),
      node("1.2", fact),
    );
    expect(measure(ledger).phase).toBe("decomposing");
  });

  it("is building when decomposition is closed with unbuilt leaves", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", buildable(10), build(1, 10)),
      node("1.2", buildable(20)),
    );
    expect(measure(ledger).phase).toBe("building");
  });
});

describe("inventionProgress", () => {
  it("counts every field of a mixed ledger", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", split),
      node("1.2", buildable(20)),
      node("1.1.1", buildable(10), build(1, 7)),
      node("1.1.2", null),
    );
    expect(measure(ledger).progress).toEqual({
      nodes: 5,
      leaves: 3,
      max_depth: 2,
      needs_knowledge: 1,
      needs_decision: 0,
      needs_resolution: 0,
      blocked: 0,
      waiting: 2,
      ready_to_build: 1,
      complete: 1,
      estimated_loc: 30,
      built_loc: 7,
      estimate_ratio: null,
    });
  });

  it("counts needs_resolution nodes", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", contingent),
      node("1.2", fact),
    );
    expect(measure(ledger).progress.needs_resolution).toBe(1);
  });

  it("sets estimate_ratio from three completed buildable nodes", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", split),
      node("1.2", buildable(10), build(1, 20)),
      node("1.1.1", buildable(10), build(2, 20)),
      node("1.1.2", buildable(10), build(3, 20)),
    );
    expect(measure(ledger).progress.estimate_ratio).toBe(2);
  });
});

describe("inventionProgress stale", () => {
  const tree = () =>
    ledgerOf(
      node("1", split, build(3, 30, [1, 2])),
      node("1.1", buildable(10), build(1, 10)),
      node("1.2", buildable(20), build(2, 20)),
    );

  it("counts stale nodes and leaves complete out of built lines", () => {
    const ledger = tree();
    const statuses = inventionStatuses(ledger, new Set(["1.1"]));
    const progress = inventionProgress(ledger, statuses);
    expect(progress.stale).toBe(1);
    expect(progress.waiting).toBe(1);
    expect(progress.complete).toBe(1);
    expect(progress.built_loc).toBe(20);
    expect(inventionPhase(ledger, statuses)).toBe("building");
  });

  it("omits the stale field when nothing is stale", () => {
    expect(measure(tree()).progress).not.toHaveProperty("stale");
  });
});
