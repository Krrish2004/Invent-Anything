import { describe, expect, it } from "vitest";
import type { InventionEvent } from "./inventionEvents.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionReport } from "./inventionReport.js";
import { inventionStatuses } from "./inventionStatus.js";

const evidence = `ev_${"a".repeat(64)}`;
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [
    { basis: "observed" as const, reference: "r", evidence_id: evidence },
    { basis: "derived" as const, reference: "d" },
  ],
};
const node = (
  id: string,
  title: string,
  decision: InventionNode["decision"],
  build: InventionNode["build"] = null,
): InventionNode => ({
  node_id: id,
  title,
  goal: `goal ${id}`,
  knowledge,
  decision,
  build,
});
const buildFor = (
  loc: number,
  mutation?: { mutants: number; killed: number },
) =>
  ({
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [],
    test_files: [],
    loc,
    test_command: ["t"],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
    ...(mutation === undefined ? {} : { mutation }),
  }) as InventionNode["build"];
const buildable = {
  kind: "buildable" as const,
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 50,
  depends_on: [],
};
const ledger: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "Demo",
  revision: 4,
  nodes: {
    "1": node("1", "Root", { kind: "split", glue: "g" }),
    "1.1": node(
      "1.1",
      "Small",
      buildable,
      buildFor(30, { mutants: 4, killed: 3 }),
    ),
    "1.2": node("1.2", "Wall", {
      kind: "blocked",
      constraint: "No oracle",
      unblock_condition: null,
      invariant: true,
      best_achievable: "A heuristic",
    }),
  },
};
const event = (
  at: string,
  command: InventionEvent["command"],
): InventionEvent => ({ revision: 1, at, operation: "op", command });
const outcome = (passed: boolean) => ({
  kind: "record_build" as const,
  node_id: "1.1",
  outcome: {
    passed,
    files: [],
    test_files: [],
    test_command: ["t"],
    exit_code: 0,
    duration_ms: 1,
  },
});

describe("inventionReport", () => {
  const statuses = inventionStatuses(ledger);

  it("renders a small ledger deterministically", () => {
    expect(inventionReport(ledger, statuses)).toBe(
      [
        "# Demo",
        "",
        "goal 1",
        "",
        "Verdict: bounded (1.2 Wall: No oracle)",
        "Progress: 1/3 nodes complete, 30/50 lines built",
        "",
        "## Tree",
        "",
        "- `1` Root — waiting",
        "  - `1.1` Small — complete, 30 lines, mutation 3/4",
        "  - `1.2` Wall — blocked",
        "",
        "## Constraints",
        "",
        "- `1.2` Wall — invariant: No oracle (best achievable: A heuristic)",
        "",
        "## Knowledge sources",
        "",
        "- observed: 3, derived: 3, inferred: 0",
        "- citing evidence_id: 3",
        "",
      ].join("\n"),
    );
  });

  it("marks spilled builds and adds history when events are given", () => {
    const spilled = {
      ...ledger,
      nodes: {
        ...ledger.nodes,
        "1.1": node("1.1", "Small", buildable, buildFor(130)),
      },
    };
    const text = inventionReport(spilled, inventionStatuses(spilled), [
      event("2026-01-01T00:00:00.000Z", {
        kind: "start",
        name: "n",
        goal: "g",
      }),
      event("2026-01-02T00:00:00.000Z", outcome(true)),
      event("2026-01-03T00:00:00.000Z", outcome(false)),
    ]);
    expect(text).toContain("`1.1` Small — complete, 130 lines, spilled");
    expect(text).toContain(
      "## History\n\n- 3 events, 2 builds, 1 failed\n- first 2026-01-01T00:00:00.000Z, last 2026-01-03T00:00:00.000Z\n",
    );
  });

  it("reports an empty history and no constraints", () => {
    const open: InventionLedger = {
      ...ledger,
      nodes: { "1": node("1", "Root", null) },
    };
    const text = inventionReport(open, inventionStatuses(open), []);
    expect(text).toContain("Verdict: open\n");
    expect(text).toContain("## Constraints\n\nNone.\n");
    expect(text).toContain("## History\n\n- No events.\n");
  });
});

describe("inventionReport stale", () => {
  it("shows a stale node as stale and its parent as waiting", () => {
    const stale = inventionStatuses(ledger, new Set(["1.1"]));
    const text = inventionReport(ledger, stale);
    expect(text).toContain("- `1.1` Small — stale, 30 lines");
    expect(text).toContain("- `1` Root — waiting");
  });
});
