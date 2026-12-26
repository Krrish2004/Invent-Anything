import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { NestedLeaf } from "../../domain/invention/inventionNested.js";
import { nestedRunSchema } from "../../domain/invention/inventionNestedRuns.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok } from "../../domain/result.js";
import { ON_DISK } from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import { childLedger } from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import {
  nestedChildRow,
  nestedChildState,
  nestedLimitations,
  nestedNotStarted,
  nestedRefusal,
} from "./InventionNestedChildRow.js";

type State = ReturnType<typeof nestedChildState>;
type Extra = Partial<InventionResult>;

const LEAF: NestedLeaf = { node_id: "1.1", path: "mm" };
const NONE = nestedChildState(null);
const OPEN = nestedChildState(childLedger());
const DONE = nestedChildState(childLedger(ON_DISK));

/** What a run of the unfinished child answers, with the given fields set. */
const answer = (extra: Extra = {}): InventionResult => ({
  ...projectInvention(childLedger()),
  ...extra,
});

/** The row of a run that ended well, between two states of the child. */
const rowOf = (before: State, after: State, extra?: Extra) =>
  nestedChildRow(LEAF, { before, after, result: ok(answer(extra)) });

describe("nestedChildState", () => {
  it("counts nothing for a folder with no ledger", () => {
    expect(NONE).toEqual({ nodes: 0, complete: 0 });
  });

  it("gives the nodes, the complete nodes and the phase of a ledger", () => {
    expect(OPEN).toEqual({ nodes: 1, complete: 0, phase: "building" });
    expect(DONE).toEqual({ nodes: 1, complete: 1, phase: "complete" });
  });
});

describe("nestedChildRow", () => {
  it("prioritizes verification problems and drops superseded findings", () => {
    const failed = rowOf(OPEN, DONE, {
      limitations: ["a", "b", "c", "d", "e"],
      verification: { ok: false, problems: ["Replay mismatch"] },
    });
    expect(failed.limitations?.[0]).toBe("Replay mismatch");
    expect(nestedLimitations([failed])[0]).toContain("mm: Replay mismatch");
    expect(nestedLimitations([failed, rowOf(DONE, DONE)])).toEqual([]);
  });

  it("says the child moved when a count went up", () => {
    expect(rowOf(NONE, OPEN).moved).toBe(true);
    expect(rowOf(OPEN, DONE).moved).toBe(true);
    expect(rowOf(OPEN, OPEN).moved).toBe(false);
  });

  it("says the child moved when a complete child is left unfinished", () => {
    // A reverify recorded a failed rebuild: the next run invents the child and can repair it.
    expect(rowOf(DONE, OPEN).moved).toBe(true);
    const result = err(new AnalysisInputError("invent", { userMessage: "x" }));
    const failed = nestedChildRow(LEAF, { before: DONE, after: OPEN, result });
    expect(failed.moved).toBe(true);
    // The ledger decides, not the answer: this run says `building` and left the ledger complete.
    const refused = rowOf(DONE, DONE);
    expect(refused.phase).toBe("building");
    expect(refused.moved).toBe(false);
  });

  it("carries the phase, the spend and the limitations of the run", () => {
    const spend = { usd: 1.5, runs: 3, input_tokens: 30, output_tokens: 6 };
    const row = rowOf(NONE, OPEN, { spend, limitations: ["stopped"] });
    expect(row).toEqual({
      node_id: "1.1",
      path: "mm",
      phase: "building",
      pinned: false,
      moved: true,
      limitations: ["stopped"],
      spend,
    });
    expect(nestedRunSchema.safeParse(row).success).toBe(true);
  });

  it("has no optional key for a run that said and spent nothing", () => {
    const keys = ["node_id", "path", "phase", "pinned", "moved"];
    expect(Object.keys(rowOf(OPEN, OPEN))).toEqual(keys);
    expect(Object.keys(rowOf(OPEN, OPEN, { limitations: [] }))).toEqual(keys);
  });

  it("keeps at most five limitations, each cut to 300 characters", () => {
    const limitations = ["x".repeat(400), "b", "c", "d", "e", "f"];
    const row = rowOf(OPEN, OPEN, { limitations });
    expect(row.limitations).toHaveLength(5);
    expect(row.limitations?.[0]).toBe(`${"x".repeat(299)}…`);
    expect(row.limitations?.[4]).toBe("e");
  });

  it("turns a failed run into the reason and takes the phase from the ledger", () => {
    const userMessage = "x".repeat(500);
    const result = err(new AnalysisInputError("invent", { userMessage }));
    const row = nestedChildRow(LEAF, { before: NONE, after: OPEN, result });
    expect(row).toEqual({
      node_id: "1.1",
      path: "mm",
      phase: "building",
      pinned: false,
      moved: true,
      reason: `${"x".repeat(399)}…`,
    });
    // With no ledger after a failed run there is no phase to report.
    const bare = nestedChildRow(LEAF, { before: NONE, after: NONE, result });
    expect("phase" in bare).toBe(false);
    expect(bare.moved).toBe(false);
  });
});

describe("nestedRefusal and nestedNotStarted", () => {
  const planner = {
    node_id: "1",
    attempts: 0,
    decided: null,
    reason: "The planner could not start: no claude",
    not_started: true as const,
  };
  const builder = {
    node_id: "1.2",
    attempts: 0,
    passed: false,
    reason: "The builder could not start: spawn ENOENT",
    not_started: true as const,
  };
  const stopped = "Node 1.1: the nested invention in mm stopped.";
  const ending = "so IA stopped; fix it and rerun.";

  it("makes the row of a child that was not run", () => {
    expect(nestedRefusal(LEAF, "no budget is left")).toEqual({
      node_id: "1.1",
      path: "mm",
      pinned: false,
      moved: false,
      reason: "no budget is left",
    });
    expect(nestedRefusal(LEAF, "y".repeat(500)).reason).toHaveLength(400);
  });

  it("names the builder that could not start", () => {
    const said = nestedNotStarted(LEAF, answer({ dispatched: [builder] }));
    expect(said).toBe(
      `${stopped} Its node 1.2: the builder could not start (spawn ENOENT), ${ending}`,
    );
  });

  it("names the planner first when both could not start", () => {
    const both = answer({ planned: [planner], dispatched: [builder] });
    expect(nestedNotStarted(LEAF, both)).toBe(
      `${stopped} Its node 1: the planner could not start (no claude), ${ending}`,
    );
  });

  it("is undefined when every run of the child started", () => {
    expect(nestedNotStarted(LEAF, answer())).toBeUndefined();
    const ran = answer({
      planned: [{ node_id: "1", attempts: 1, decided: "buildable" }],
      dispatched: [{ node_id: "1", attempts: 2, passed: false }],
    });
    expect(nestedNotStarted(LEAF, ran)).toBeUndefined();
  });

  it("propagates an unresolved stall but ignores the one a later attempt cleared", () => {
    const stalled = {
      class: "provider_limit" as const,
      retry_at: "2100-01-01T01:00:00Z",
    };
    const row = { node_id: "1", attempts: 0, passed: false, stalled };
    expect(nestedNotStarted(LEAF, answer({ dispatched: [row] }))).toContain(
      stalled.retry_at,
    );
    const retried = { node_id: "1", attempts: 1, passed: true };
    expect(
      nestedNotStarted(LEAF, answer({ dispatched: [row, retried] })),
    ).toBeUndefined();
  });
});
