import { describe, expect, it } from "vitest";
import { addDependency } from "./inventionDepend.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";

const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const leaf = (id: string, depends_on: string[] = []): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: "g",
  knowledge,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 10,
    depends_on,
  },
  build: null,
});
const split = (id: string): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: "g",
  knowledge,
  decision: { kind: "split", glue: "g" },
  build: null,
});
const ledger = (): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 4,
  nodes: Object.fromEntries(
    [split("1"), split("1.1"), leaf("1.1.1"), leaf("1.1.2"), leaf("1.2")].map(
      (node) => [node.node_id, node],
    ),
  ),
});

describe("addDependency", () => {
  it("appends an earlier node to a buildable's depends_on and bumps the revision", () => {
    const result = addDependency(ledger(), "1.2", "1.1.1");
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.revision).toBe(5);
    const decision = result.value.nodes["1.2"]?.decision;
    expect(decision?.kind === "buildable" && decision.depends_on).toEqual([
      "1.1.1",
    ]);
    expect(inventionLedgerProblems(result.value)).toEqual([]);
  });

  it("refuses a later node even for a split, and a repeat changes nothing", () => {
    const split = addDependency(ledger(), "1.1", "1.2");
    expect(split.ok).toBe(false);
    const once = addDependency(ledger(), "1.2", "1.1.2");
    if (!once.ok) throw new Error(once.error.message);
    const twice = addDependency(once.value, "1.2", "1.1.2");
    if (!twice.ok) throw new Error(twice.error.message);
    const decision = twice.value.nodes["1.2"]?.decision;
    expect(decision?.kind === "buildable" && decision.depends_on).toEqual([
      "1.1.2",
    ]);
    expect(twice.value.revision).toBe(once.value.revision);
  });

  it("refuses a dependency that is not built earlier, and unknown nodes", () => {
    const forward = addDependency(ledger(), "1.1.1", "1.2");
    expect(forward.ok ? undefined : forward.error.rule).toBe(
      "invalid_dependency",
    );
    expect(addDependency(ledger(), "9", "1.1.1").ok ? "ok" : "refused").toBe(
      "refused",
    );
    expect(addDependency(ledger(), "1.2", "9").ok ? "ok" : "refused").toBe(
      "refused",
    );
  });
});
