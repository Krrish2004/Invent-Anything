import { describe, expect, it } from "vitest";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";
import { inventionWaves } from "./inventionWaves.js";

const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const buildable = (
  depends_on: string[] = [],
  estimated_loc = 10,
): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc,
  depends_on,
});
const split: InventionDecision = { kind: "split", glue: "g" };
const node = (
  id: string,
  decision: InventionDecision | null,
  withKnowledge = true,
): InventionNode => ({
  node_id: id,
  title: id,
  goal: id,
  knowledge: withKnowledge ? knowledge : null,
  decision,
  build: null,
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "t",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
const run = (ledger: InventionLedger) =>
  inventionWaves(ledger, inventionStatuses(ledger));

describe("inventionWaves", () => {
  it("schedules leaves, then the split that joins them", () => {
    const out = run(
      ledgerOf(
        node("1", split),
        node("1.1", buildable([], 5)),
        node("1.2", buildable([], 7)),
      ),
    );
    expect(out).toEqual({
      waves: [
        { wave: 1, node_ids: ["1.1", "1.2"], estimated_loc: 12 },
        { wave: 2, node_ids: ["1"], estimated_loc: 0 },
      ],
      unschedulable: [],
    });
  });

  it("respects depends_on across leaves", () => {
    const out = run(
      ledgerOf(
        node("1", split),
        node("1.1", buildable(["1.2"])),
        node("1.2", buildable()),
      ),
    );
    expect(out.waves.map((w) => w.node_ids)).toEqual([["1.2"], ["1.1"], ["1"]]);
    expect(out.waves.map((w) => w.wave)).toEqual([1, 2, 3]);
  });

  it("reports blocked and undecided work as unschedulable, in pre-order", () => {
    const blocked: InventionDecision = {
      kind: "blocked",
      constraint: "c",
      unblock_condition: null,
      invariant: true,
    };
    const out = run(
      ledgerOf(
        node("1", split),
        node("1.1", buildable(["1.2"])),
        node("1.2", blocked),
      ),
    );
    expect(out.waves).toEqual([]);
    expect(out.unschedulable).toEqual(["1", "1.1", "1.2"]);
  });

  it("starts from complete nodes and lists needs_* nodes", () => {
    const fact: InventionDecision = {
      kind: "atomic_fact",
      statement: "s",
      sources: knowledge.sources,
    };
    const out = run(
      ledgerOf(node("1", split), node("1.1", fact), node("1.2", null, false)),
    );
    expect(out.waves).toEqual([]);
    expect(out.unschedulable).toEqual(["1", "1.2"]);
  });

  it("returns nothing for a fully complete ledger", () => {
    const fact: InventionDecision = {
      kind: "atomic_fact",
      statement: "s",
      sources: knowledge.sources,
    };
    expect(run(ledgerOf(node("1", fact)))).toEqual({
      waves: [],
      unschedulable: [],
    });
  });
});
