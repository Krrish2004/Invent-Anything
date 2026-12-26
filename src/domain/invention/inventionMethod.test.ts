import { describe, expect, it } from "vitest";
import type { InventionBuildOutcome } from "./inventionBuild.js";
import type { InventionLedger } from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { nextInventionAction } from "./inventionNextAction.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const buildable = {
  kind: "buildable" as const,
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: [],
};
const split = {
  kind: "split" as const,
  glue: "join",
  children: [
    { title: "Left", goal: "left part" },
    { title: "Right", goal: "right part" },
  ],
};
const passing = (path: string, sha256 = "a"): InventionBuildOutcome => ({
  passed: true,
  files: path === "" ? [] : [{ path, sha256, loc: 10 }],
  test_files: [{ path: `${path}.test`, sha256: "b", loc: 5 }],
  test_command: ["test"],
  exit_code: 0,
  duration_ms: 1,
});
const record = (node_id: string, outcome: InventionBuildOutcome) =>
  ({ kind: "record_build", node_id, outcome }) as const;
const know = (node_id: string) =>
  ({ kind: "record_knowledge", node_id, knowledge }) as const;

const apply = (ledger: InventionLedger, command: InventionCommand) => {
  const result = applyInventionCommand(ledger, command);
  if (!result.ok) throw new Error(result.error.message);
  expect(inventionLedgerProblems(result.value)).toEqual([]);
  return result.value;
};
const next = (ledger: InventionLedger) =>
  nextInventionAction(ledger, inventionStatuses(ledger)).action;
const drive = (steps: readonly [InventionCommand, string][]) =>
  steps.reduce(
    (ledger, [command, expected]) => {
      const after = apply(ledger, command);
      expect(next(after)).toBe(expected);
      return after;
    },
    startInvention("Thing", "make a thing"),
  );

const fullSteps: [InventionCommand, string][] = [
  [know("1"), "decide"],
  [{ kind: "decide", node_id: "1", decision: split }, "record_knowledge"],
  [know("1.1"), "decide"],
  [know("1.2"), "decide"],
  [{ kind: "decide", node_id: "1.1", decision: buildable }, "decide"],
  [{ kind: "decide", node_id: "1.2", decision: buildable }, "build"],
  [record("1.1", passing("left.ts")), "build"],
  [record("1.2", passing("right.ts")), "build"],
  [record("1", passing("")), "complete"],
];

const gluedSplit = {
  ...split,
  children: [
    { title: "Inner one", goal: "first inner part" },
    { title: "Inner two", goal: "second inner part" },
  ],
  depends_on: ["1.1"],
};
const gluedSteps: [InventionCommand, string][] = [
  [know("1"), "decide"],
  [{ kind: "decide", node_id: "1", decision: split }, "record_knowledge"],
  [know("1.1"), "decide"],
  [know("1.2"), "decide"],
  [{ kind: "decide", node_id: "1.1", decision: buildable }, "decide"],
  [
    { kind: "decide", node_id: "1.2", decision: gluedSplit },
    "record_knowledge",
  ],
  [know("1.2.1"), "decide"],
  [know("1.2.2"), "decide"],
  [{ kind: "decide", node_id: "1.2.1", decision: buildable }, "decide"],
  [{ kind: "decide", node_id: "1.2.2", decision: buildable }, "build"],
];

describe("applyInventionCommand with a glued split", () => {
  it("holds a split node until its dependency is built, and rebuilds it when that changes", () => {
    const open = drive(gluedSteps);
    expect(inventionStatuses(open).get("1.2")).toBe("waiting");
    const built = [
      record("1.1", passing("a.ts")),
      record("1.2.1", passing("b.ts")),
      record("1.2.2", passing("c.ts")),
    ].reduce(apply, open);
    expect(inventionStatuses(built).get("1.2")).toBe("ready_to_build");
    const glued = apply(built, record("1.2", passing("")));
    expect(inventionStatuses(glued).get("1.2")).toBe("complete");
    const done = apply(glued, record("1", passing("")));
    expect(inventionStatuses(done).get("1")).toBe("complete");
    const rebuilt = apply(done, record("1.1", passing("a.ts", "changed")));
    expect(inventionStatuses(rebuilt).get("1.2")).toBe("ready_to_build");
  });
});

describe("applyInventionCommand", () => {
  it("drives a three-node invention to complete through commands only", () => {
    const ledger = drive(fullSteps);
    expect([...inventionStatuses(ledger).values()]).toEqual([
      "complete",
      "complete",
      "complete",
    ]);
  });

  it("refuses a build before decomposition closes and keeps the ledger", () => {
    const start = startInvention("Thing", "make a thing");
    const result = applyInventionCommand(start, record("1", passing("a.ts")));
    expect(result).toMatchObject({
      ok: false,
      error: { rule: "decomposition_open" },
    });
    expect(start.revision).toBe(1);
  });

  it("refuses a decision without knowledge", () => {
    const result = applyInventionCommand(startInvention("T", "g"), {
      kind: "decide",
      node_id: "1",
      decision: buildable,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { rule: "knowledge_required" },
    });
  });

  it("returns the root to ready_to_build when a leaf is rebuilt", () => {
    const done = drive(fullSteps);
    const rebuilt = apply(done, record("1.1", passing("left.ts", "changed")));
    const statuses = inventionStatuses(rebuilt);
    expect(statuses.get("1")).toBe("ready_to_build");
    expect(statuses.get("1.1")).toBe("complete");
    expect(next(rebuilt)).toBe("build");
  });

  it("inserts a leaf through a command, keeping the built leaf complete", () => {
    const done = drive(fullSteps);
    const inserted = apply(done, {
      kind: "insert",
      anchor: "1.1",
      side: "after",
      title: "Extra",
      goal: "an extra part",
    });
    const statuses = inventionStatuses(inserted);
    expect(statuses.get("1.1.1")).toBe("complete");
    expect(statuses.get("1.1.2")).toBe("needs_knowledge");
    expect(statuses.get("1")).not.toBe("complete");
  });

  it("refuses an insert at the root with not_insertable", () => {
    const result = applyInventionCommand(drive(fullSteps), {
      kind: "insert",
      anchor: "1",
      side: "before",
      title: "Extra",
      goal: "g",
    });
    expect(result).toMatchObject({
      ok: false,
      error: { rule: "not_insertable" },
    });
  });
});
