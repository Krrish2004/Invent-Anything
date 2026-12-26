import { describe, expect, it } from "vitest";
import { violation } from "./inventionViolation.js";
import type {
  InventionRule,
  InventionViolation,
} from "./inventionViolation.js";

describe("violation", () => {
  it("builds a failed result carrying every field", () => {
    const result = violation("unknown_node", "1.2", "Node 1.2 does not exist.");
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected a failed result");
    const expected: InventionViolation = {
      rule: "unknown_node",
      node_id: "1.2",
      message: "Node 1.2 does not exist.",
    };
    expect(result.error).toEqual(expected);
  });

  it("accepts every v3 rule name", () => {
    const v3Rules: InventionRule[] = [
      "tree_order",
      "not_swappable",
      "claimed_elsewhere",
      "nothing_to_claim",
      "tests_weak",
    ];
    for (const rule of v3Rules) {
      const result = violation(rule, "1", "refused");
      if (result.ok) throw new Error("expected a failed result");
      expect(result.error.rule).toBe(rule);
    }
  });

  it("accepts every v2 rule name", () => {
    const v2Rules: InventionRule[] = [
      "undeclared_dependency",
      "tests_not_red",
      "stale_revision",
      "not_regroupable",
      "proposal_needs_fresh_invention",
    ];
    for (const rule of v2Rules) {
      const result = violation(rule, "1", "refused");
      if (result.ok) throw new Error("expected a failed result");
      expect(result.error.rule).toBe(rule);
    }
  });

  it("accepts every v4 rule name", () => {
    const v4Rules: InventionRule[] = ["not_insertable", "catalog_drift"];
    for (const rule of v4Rules) {
      const result = violation(rule, "1", "refused");
      if (result.ok) throw new Error("expected a failed result");
      expect(result.error.rule).toBe(rule);
    }
  });

  it("accepts the v6 rule name", () => {
    const result = violation("mount_drift", "1", "refused");
    if (result.ok) throw new Error("expected a failed result");
    expect(result.error.rule).toBe("mount_drift");
  });

  it("accepts the v7 rule name", () => {
    const result = violation("existing_missing", "1", "refused");
    if (result.ok) throw new Error("expected a failed result");
    expect(result.error.rule).toBe("existing_missing");
  });
});
