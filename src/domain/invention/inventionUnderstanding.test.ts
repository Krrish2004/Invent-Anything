import { describe, expect, it } from "vitest";
import { inventionLedgerSchema, INVENTION_ROOT_ID } from "./inventionLedger.js";
import type { InventionKnowledge } from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import { recordKnowledge, startInvention } from "./inventionUnderstanding.js";

const knowledge = (what: string): InventionKnowledge => ({
  what_it_is: what,
  what_it_does: "Does things.",
  sources: [{ basis: "observed", reference: "docs" }],
});

describe("startInvention", () => {
  it("creates a valid revision 1 ledger with an empty root", () => {
    const ledger = startInvention("Widget", "Make a widget.");
    expect(inventionLedgerSchema.safeParse(ledger).success).toBe(true);
    expect(inventionLedgerProblems(ledger)).toEqual([]);
    expect(ledger.revision).toBe(1);
    expect(ledger.name).toBe("Widget");
    expect(ledger.nodes).toEqual({
      [INVENTION_ROOT_ID]: {
        node_id: INVENTION_ROOT_ID,
        title: "Widget",
        goal: "Make a widget.",
        knowledge: null,
        decision: null,
        build: null,
      },
    });
  });
});

describe("recordKnowledge", () => {
  it("stores knowledge, bumps the revision and leaves the input unchanged", () => {
    const ledger = startInvention("Widget", "Make a widget.");
    const snapshot = structuredClone(ledger);
    const result = recordKnowledge(ledger, "1", knowledge("A"));
    expect(result.ok && result.value.revision).toBe(2);
    expect(result.ok && result.value.nodes["1"]?.knowledge).toEqual(
      knowledge("A"),
    );
    expect(ledger).toEqual(snapshot);
  });

  it("replaces earlier knowledge", () => {
    const first = recordKnowledge(
      startInvention("W", "g"),
      "1",
      knowledge("A"),
    );
    const second =
      first.ok && recordKnowledge(first.value, "1", knowledge("B"));
    expect(second && second.ok && second.value.nodes["1"]?.knowledge).toEqual(
      knowledge("B"),
    );
    expect(second && second.ok && second.value.revision).toBe(3);
  });

  it("refuses an unknown node", () => {
    const result = recordKnowledge(
      startInvention("W", "g"),
      "1.1",
      knowledge("A"),
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.rule).toBe("unknown_node");
    expect(!result.ok && result.error.node_id).toBe("1.1");
  });

  it("refuses an inherited property name as node id", () => {
    const result = recordKnowledge(
      startInvention("W", "g"),
      "toString",
      knowledge("A"),
    );
    expect(!result.ok && result.error.rule).toBe("unknown_node");
  });
});
