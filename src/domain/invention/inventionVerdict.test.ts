import { describe, expect, it } from "vitest";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";
import { inventionVerdict } from "./inventionVerdict.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "ref" }],
};
const split: InventionDecision = { kind: "split", glue: "glue" };
const blocked = (constraint: string): InventionDecision => ({
  kind: "blocked",
  constraint,
  unblock_condition: null,
  invariant: true,
});
const contingent = (constraint: string): InventionDecision => ({
  kind: "blocked",
  constraint,
  unblock_condition: null,
});
const buildable = (estimated_loc: number): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc,
  depends_on: [],
});
const passing: InventionBuild = {
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 5,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
};
const node = (
  node_id: string,
  decision: InventionDecision | null,
  build: InventionBuild | null = null,
): InventionNode => ({
  node_id,
  title: `T${node_id}`,
  goal: "goal",
  knowledge: decision === null && node_id === "1.x" ? null : knowledge,
  decision,
  build,
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
const verdictOf = (ledger: InventionLedger) =>
  inventionVerdict(ledger, inventionStatuses(ledger));

describe("inventionVerdict", () => {
  it("is open while a node still needs a decision", () => {
    const verdict = verdictOf(
      ledgerOf(node("1", split), node("1.1", buildable(10)), node("1.2", null)),
    );
    expect(verdict).toEqual({
      kind: "open",
      constraints: [],
      remaining_estimated_loc: 10,
    });
  });

  it("is buildable_now when closed with unbuilt buildable nodes", () => {
    const verdict = verdictOf(
      ledgerOf(
        node("1", split),
        node("1.1", buildable(10)),
        node("1.2", buildable(25)),
      ),
    );
    expect(verdict).toEqual({
      kind: "buildable_now",
      constraints: [],
      remaining_estimated_loc: 35,
    });
  });

  it("is bounded with pre-order constraints when a node is blocked", () => {
    const verdict = verdictOf(
      ledgerOf(
        node("1", split),
        node("1.1", split),
        node("1.1.1", blocked("no api")),
        node("1.1.2", buildable(7)),
        node("1.2", blocked("no license")),
      ),
    );
    expect(verdict.kind).toBe("bounded");
    expect(verdict.constraints).toEqual([
      "1.1.1 T1.1.1: no api",
      "1.2 T1.2: no license",
    ]);
    expect(verdict.remaining_estimated_loc).toBe(7);
  });

  it("stays open for a contingent blocked node and lists no constraint", () => {
    const verdict = verdictOf(
      ledgerOf(
        node("1", split),
        node("1.1", contingent("no api")),
        node("1.2", buildable(7)),
      ),
    );
    expect(verdict).toEqual({
      kind: "open",
      constraints: [],
      remaining_estimated_loc: 7,
    });
  });

  it("is bounded by invariant nodes only, ignoring contingent ones", () => {
    const verdict = verdictOf(
      ledgerOf(
        node("1", split),
        node("1.1", blocked("law")),
        node("1.2", contingent("fixable")),
      ),
    );
    expect(verdict.kind).toBe("open");
    expect(verdict.constraints).toEqual(["1.1 T1.1: law"]);
  });

  it("is complete when the root is complete, with nothing remaining", () => {
    const verdict = verdictOf(ledgerOf(node("1", buildable(40), passing)));
    expect(verdict).toEqual({
      kind: "complete",
      constraints: [],
      remaining_estimated_loc: 0,
    });
  });

  it("excludes completed buildable nodes from the remaining sum", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", buildable(10), passing),
      node("1.2", buildable(25)),
    );
    expect(verdictOf(ledger).remaining_estimated_loc).toBe(25);
  });

  it("prefers open over bounded", () => {
    const verdict = verdictOf(
      ledgerOf(node("1", split), node("1.1", blocked("c")), node("1.2", null)),
    );
    expect(verdict.kind).toBe("open");
    expect(verdict.constraints).toEqual(["1.1 T1.1: c"]);
  });
});
