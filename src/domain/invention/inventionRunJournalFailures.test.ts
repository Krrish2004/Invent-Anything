import { describe, expect, it } from "vitest";

import {
  lastFailures,
  plannerFaults,
  type InventionRunRow,
} from "./inventionRunJournal.js";

const row = (patch: Partial<InventionRunRow> = {}): InventionRunRow => ({
  at: "2026-11-27T10:00:00.000Z",
  operation: "dispatch_invention",
  kind: "builder",
  node_id: "1.1",
  attempts: 1,
  ok: true,
  ...patch,
});
const failed = (node_id: string, reason?: string) =>
  row({ node_id, ok: false, ...(reason !== undefined && { reason }) });
/** A planner row that decided the node, with `model` when given, unless the patch says otherwise. */
const planner = (
  node_id: string,
  model?: string,
  patch: Partial<InventionRunRow> = {},
) =>
  row({
    kind: "planner",
    operation: "plan_invention",
    node_id,
    ...(model !== undefined && { models: [model] }),
    ...patch,
  });
/** A dispatched entry whose build failed on the planner's decision. */
const fault = (
  node_id: string,
  patch: { readonly glue?: true; readonly not_started?: true } = {},
) => ({
  node_id,
  attempts: 1,
  passed: false,
  decision_fault: true as const,
  ...patch,
});

describe("lastFailures", () => {
  it("keeps the newest failure of a node and forgets one that passed later", () => {
    const failures = lastFailures([
      failed("1.1", "first"),
      failed("1.2", "broken"),
      failed("1.1", "second"),
      row({ node_id: "1.2" }),
    ]);
    expect([...failures]).toEqual([["1.1", "second"]]);
    expect(lastFailures([]).size).toBe(0);
  });

  it("includes a failed glue build and gives a default for a missing reason", () => {
    const failures = lastFailures([
      { ...failed("1", "boot test failed"), kind: "glue" },
      failed("1.1"),
    ]);
    expect(failures.get("1")).toBe("boot test failed");
    expect(failures.get("1.1")).toBe("The build failed and gave no reason.");
  });

  it("skips a builder that could not start, in both directions", () => {
    const notStarted = row({ ok: false, not_started: true, reason: "ENOENT" });
    expect(lastFailures([notStarted]).size).toBe(0);
    const both = lastFailures([failed("1.1", "real"), notStarted]);
    expect(both.get("1.1")).toBe("real");
  });

  it("keeps a node's failure when its planner refused or could not start", () => {
    const failures = lastFailures([
      failed("1.1", "real"),
      planner("1.1", "opus", { ok: false, reason: "not JSON" }),
      planner("1.1", undefined, { ok: false, not_started: true }),
    ]);
    expect([...failures]).toEqual([["1.1", "real"]]);
  });

  it("forgets a node's failure once the planner decided the node again", () => {
    const replaced = [failed("1.1", "real"), planner("1.1", "opus")];
    expect(lastFailures(replaced).size).toBe(0);
    const again = lastFailures([...replaced, failed("1.1", "new")]);
    expect([...again]).toEqual([["1.1", "new"]]);
  });

  it("forgets the failures below a node the planner planned again", () => {
    const failures = lastFailures([
      failed("1.1.1", "old leaf"),
      failed("1.1.2.1", "old deep leaf"),
      failed("1.2", "sibling"),
      failed("1.2.1", "under the sibling"),
      planner("1.1", undefined, { ok: false, not_started: true }),
    ]);
    expect([...failures.keys()]).toEqual(["1.2", "1.2.1"]);
  });
});

describe("plannerFaults", () => {
  it("charges each decision fault to the model that decided the leaf", () => {
    const rows = [planner("1.1", "opus"), planner("1.2", "haiku")];
    const built = { node_id: "1.2", attempts: 1, passed: false };
    const faults = plannerFaults(rows, [
      fault("1.1"),
      fault("1.2"),
      fault("1.1"),
      built,
    ]);
    expect([...faults]).toEqual([
      ["opus", 2],
      ["haiku", 1],
    ]);
  });

  it("follows the latest decided row: a refusal changes nothing, a new decision does", () => {
    const rows = [
      planner("1.1", "haiku"),
      planner("1.1", "sonnet", { ok: false, reason: "not JSON" }),
    ];
    const first = plannerFaults(rows, [fault("1.1")]);
    expect([...first]).toEqual([["haiku", 1]]);
    const decidedAgain = [...rows, planner("1.1", "opus")];
    const second = plannerFaults(decidedAgain, [fault("1.1")]);
    expect([...second]).toEqual([["opus", 1]]);
  });

  it("charges no model when a planner without a model decided the node last", () => {
    const rows = [planner("1.1", "opus"), planner("1.1")];
    expect(plannerFaults(rows, [fault("1.1")]).size).toBe(0);
  });

  it("counts nothing for glue, for a build that could not start and for a node no planner decided", () => {
    const rows = [planner("1", "opus"), planner("1.1", "opus"), row()];
    const faults = plannerFaults(rows, [
      fault("1", { glue: true }),
      fault("1.1", { not_started: true }),
      fault("1.2"),
    ]);
    expect(faults.size).toBe(0);
    expect(plannerFaults([], [fault("1.1")]).size).toBe(0);
    expect(plannerFaults(rows, []).size).toBe(0);
  });

  it("forgets who decided the nodes below a node the planner planned again", () => {
    const rows = [
      planner("1.1.1", "opus"),
      planner("1.2", "opus"),
      planner("1.1", "haiku"),
    ];
    const faults = plannerFaults(rows, [fault("1.1.1"), fault("1.2")]);
    expect([...faults]).toEqual([["opus", 1]]);
  });
});
