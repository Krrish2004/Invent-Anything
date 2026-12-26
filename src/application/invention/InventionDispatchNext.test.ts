import { describe, expect, it } from "vitest";

import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionNextAction } from "../../domain/invention/inventionNextAction.js";
import { nextAfterDecisionFault } from "./InventionDispatchNext.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";

const ledger = {
  nodes: { "1.1": { node_id: "1.1", title: "Parser", goal: "Parse input" } },
} as unknown as InventionLedger;

const projected: InventionNextAction = {
  action: "build",
  node_id: "9",
  title: "Other",
  goal: "Other goal",
  guidance: "keep going",
};

const failed = (node_id: string): LeafOutcome => ({
  node_id,
  attempts: 1,
  passed: false,
});

describe("nextAfterDecisionFault", () => {
  it("returns the projected action when nothing was dispatched", () => {
    expect(nextAfterDecisionFault(ledger, [], projected)).toBe(projected);
  });

  it("returns the projected action when no outcome is a decision fault", () => {
    const dispatched = [failed("1.1"), { ...failed("1.2"), reason: "x" }];
    expect(nextAfterDecisionFault(ledger, dispatched, projected)).toBe(
      projected,
    );
  });

  it("reopens the first faulted leaf with its title, goal and reason", () => {
    const dispatched: LeafOutcome[] = [
      failed("1.2"),
      { ...failed("1.1"), decision_fault: true, reason: "No test runner." },
      { ...failed("1.3"), decision_fault: true, reason: "second" },
    ];
    expect(nextAfterDecisionFault(ledger, dispatched, projected)).toEqual({
      action: "decide",
      node_id: "1.1",
      title: "Parser",
      goal: "Parse input",
      guidance:
        'The builder refused node 1.1 because its decision is at fault: No test runner. Reopen the leaf (decide kind "reopen") and decide it again so the decision fixes this, instead of building it again.',
    });
  });

  it("falls back to a default reason and empty title for an unknown node", () => {
    const dispatched: LeafOutcome[] = [
      { ...failed("toString"), decision_fault: true },
    ];
    expect(nextAfterDecisionFault(ledger, dispatched, projected)).toEqual({
      action: "decide",
      node_id: "toString",
      title: "",
      goal: "",
      guidance:
        'The builder refused node toString because its decision is at fault: the builder refused the decision Reopen the leaf (decide kind "reopen") and decide it again so the decision fixes this, instead of building it again.',
    });
  });
});
