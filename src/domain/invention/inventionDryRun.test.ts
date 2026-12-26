import { describe, expect, it } from "vitest";
import { dryRun } from "./inventionDryRun.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { startInvention } from "./inventionUnderstanding.js";

const known: InventionCommand = {
  kind: "record_knowledge",
  node_id: "1",
  knowledge: {
    what_it_is: "a thing",
    what_it_does: "does it",
    sources: [{ basis: "observed", reference: "src" }],
  },
};
const split: InventionCommand = {
  kind: "decide",
  node_id: "1",
  decision: {
    kind: "split",
    glue: "g",
    children: [
      { title: "left", goal: "left goal" },
      { title: "right", goal: "right goal" },
    ],
  },
};
const withTree = () => {
  let ledger = startInvention("demo", "Rebuild");
  for (const command of [known, split]) {
    const done = applyInventionCommand(ledger, command);
    if (!done.ok) throw new Error(done.error.message);
    ledger = done.value;
  }
  return ledger;
};
const base = withTree();
const insert = (
  anchor: string,
  title: string,
  goal = "Do the thing.",
): InventionCommand => ({ kind: "insert", anchor, side: "after", title, goal });
const stepwise = (commands: readonly InventionCommand[]) => {
  let ledger = base;
  for (const c of commands) {
    const r = applyInventionCommand(ledger, c);
    if (r.ok) ledger = r.value;
  }
  return ledger;
};

describe("dryRun", () => {
  it("matches one-by-one application for a clean sequence", () => {
    const commands = [insert("1.1", "alpha"), insert("1.2", "beta")];
    const result = dryRun(base, commands);
    expect(result.would_refuse).toEqual([]);
    expect(result.ledger).toEqual(stepwise(commands));
    expect(Object.keys(result.ledger.nodes)).toHaveLength(7);
  });

  it("lists a refused command and still applies later ones", () => {
    const commands: InventionCommand[] = [
      insert("1.1", "alpha"),
      { kind: "depend", node_id: "9.9", on: "1.1" },
      insert("1.2", "beta"),
    ];
    const result = dryRun(base, commands);
    expect(result.would_refuse).toHaveLength(1);
    expect(result.would_refuse[0]?.node_id).toBe("9.9");
    expect(result.ledger).toEqual(stepwise(commands));
    expect(Object.keys(result.ledger.nodes)).toHaveLength(7);
  });

  it("lists a command that leaves the ledger schema-invalid", () => {
    const result = dryRun(base, [insert("1.1", "alpha", "x".repeat(4001))]);
    expect(result.would_refuse).toHaveLength(1);
    const [refusal] = result.would_refuse;
    expect(refusal?.node_id).toBe("1.1.2");
    expect(refusal?.reason).toMatch(
      /^ledger invalid at "nodes\.1\.1\.2\.goal"/,
    );
    expect(Object.keys(result.ledger.nodes)).toHaveLength(5);
  });

  it("does not mutate the input ledger", () => {
    const snapshot = structuredClone(base);
    dryRun(base, [
      insert("1.1", "alpha"),
      insert("1.2", "b", "x".repeat(4001)),
    ]);
    expect(base).toEqual(snapshot);
  });
});
