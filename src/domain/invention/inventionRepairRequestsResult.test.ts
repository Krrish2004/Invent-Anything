import { describe, expect, it } from "vitest";
import {
  REPAIR_STOPS,
  repairLimitations,
  repairResultSchema,
  repairedNodeSchema,
  type RepairResult,
  type RepairedNode,
} from "./inventionRepairRequests.js";

// The result side of inventionRepairRequests.ts: the schemas and the limitation lines.

const spend = { usd: 0.5, runs: 2, input_tokens: 10, output_tokens: 20 };
const repairedNode = (over: Partial<RepairedNode> = {}): RepairedNode => ({
  node_id: "1",
  attempts: 1,
  repaired: true,
  ...over,
});
const resultOf = (over: Partial<RepairResult> = {}): RepairResult => ({
  nodes: [],
  stopped: "done",
  skipped: [],
  ...over,
});
const parses = (value: unknown): boolean =>
  repairResultSchema.safeParse(value).success;
const takesNode = (value: unknown): boolean =>
  repairedNodeSchema.safeParse(value).success;
const row = {
  node_id: "1",
  command: ["make", "boot"],
  suspects: ["1.1", "1.2.1"],
  omitted: 3,
};

describe("repairResultSchema", () => {
  it("takes a preview and refuses a negative count in it", () => {
    const preview = resultOf({ preview: [row] });
    const negative = { ...row, omitted: -1 };
    expect(repairResultSchema.parse(preview)).toStrictEqual(preview);
    expect(parses(resultOf({ preview: [] }))).toBe(true);
    expect(parses(resultOf({ preview: [negative] }))).toBe(false);
  });

  it("takes a node with every field and a skipped node", () => {
    const full = repairedNode({
      attempts: 2,
      changed: ["1.1"],
      tests_added: ["tests/test_queue.c"],
      untested: ["1.1"],
      restored: ["tests/boot_all.c"],
      removed: ["notes.md"],
      spend,
    });
    const result = resultOf({
      nodes: [full],
      stopped: "limit",
      skipped: [{ node_id: "1.2", reason: "Node 1.2 passes now." }],
    });
    expect(repairResultSchema.parse(result)).toStrictEqual(result);
  });

  it("takes a node that could not start and refuses a false flag, a negative count and an unknown key", () => {
    const stalled = repairedNode({
      attempts: 0,
      repaired: false,
      reason: "The builder could not start: claude was not found",
      not_started: true,
    });
    expect(repairedNodeSchema.parse(stalled)).toStrictEqual(stalled);
    const node = { node_id: "1", attempts: 0, repaired: false };
    expect(takesNode(node)).toBe(true);
    expect(takesNode({ ...node, not_started: false })).toBe(false);
    expect(takesNode({ ...node, attempts: -1 })).toBe(false);
    expect(takesNode({ ...node, files: [] })).toBe(false);
  });

  it("names the supported stops and refuses any other", () => {
    expect(REPAIR_STOPS).toEqual([
      "done",
      "limit",
      "budget",
      "journal_error",
      "not_started",
      "cancelled",
    ]);
    for (const stopped of REPAIR_STOPS)
      expect(parses(resultOf({ stopped })), stopped).toBe(true);
    expect(parses({ nodes: [], stopped: "tired", skipped: [] })).toBe(false);
  });
});

const notes = (over: Partial<RepairResult> = {}): string[] =>
  repairLimitations(resultOf(over));

describe("repairLimitations", () => {
  it("has no line for a clean result, with or without a preview", () => {
    expect(notes()).toEqual([]);
    expect(notes({ nodes: [repairedNode()] })).toEqual([]);
    expect(notes({ preview: [row] })).toEqual([]);
  });

  it("gives the first line of the reason of a node that was not repaired", () => {
    const reason = "\n  Node 1.1: its old tests fail:  \nFAIL tests/a.c";
    const failed = repairedNode({ repaired: false, reason });
    expect(notes({ nodes: [failed] })).toEqual([
      "Node 1 was not repaired: Node 1.1: its old tests fail:",
    ]);
  });

  it("cuts a long reason to 300 characters and says when there is none", () => {
    const long = repairedNode({ repaired: false, reason: "x".repeat(400) });
    const silent = repairedNode({ node_id: "1.2", repaired: false });
    expect(notes({ nodes: [long, silent] })).toEqual([
      `Node 1 was not repaired: ${"x".repeat(300)}`,
      "Node 1.2 was not repaired: no reason was given.",
    ]);
  });

  it("names each suspect a repair changed without a new failing test", () => {
    const loose = repairedNode({ untested: ["1.1", "1.2.1"] });
    expect(notes({ nodes: [loose] })).toEqual([
      "Node 1.1 was changed by the repair of node 1 without a new failing test; review it.",
      "Node 1.2.1 was changed by the repair of node 1 without a new failing test; review it.",
    ]);
  });

  it("names no untested suspect of a failed repair, whose files were put back", () => {
    const failed = repairedNode({
      repaired: false,
      reason: "The failing command still fails:",
      untested: ["1.1"],
    });
    expect(notes({ nodes: [failed] })).toEqual([
      "Node 1 was not repaired: The failing command still fails:",
    ]);
  });

  it("gives one line for each stop but done", () => {
    const stop = (stopped: RepairResult["stopped"]): string[] =>
      notes({ stopped });
    expect(stop("done")).toEqual([]);
    expect(stop("limit")).toEqual([
      "The limit was reached; repeat the call for the failing nodes that are left.",
    ]);
    expect(stop("budget")).toEqual([
      "The builder spend reached max_usd, so IA stopped repairing.",
    ]);
    expect(stop("journal_error")).toEqual([
      "IA stopped repairing because it could not record the run.",
    ]);
    expect(stop("not_started")).toEqual([
      "The builder could not start, so IA stopped; fix it and rerun.",
    ]);
    expect(stop("cancelled")).toEqual(["The run was cancelled."]);
  });

  it("orders the lines: not repaired, untested, skipped, then the stop", () => {
    const skipped = {
      node_id: "1.1",
      reason: "Node 1.1 records no test command.",
    };
    const lines = notes({
      nodes: [
        repairedNode({ node_id: "1.2", untested: ["1.2.1"] }),
        repairedNode({ repaired: false, reason: "The run was cancelled." }),
      ],
      stopped: "cancelled",
      skipped: [skipped],
    });
    expect(lines).toEqual([
      "Node 1 was not repaired: The run was cancelled.",
      "Node 1.2.1 was changed by the repair of node 1.2 without a new failing test; review it.",
      "Node 1.1 was skipped: Node 1.1 records no test command.",
      "The run was cancelled.",
    ]);
  });
});
