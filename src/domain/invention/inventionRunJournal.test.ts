import { describe, expect, it } from "vitest";

import {
  inventionRunRowSchema,
  lastFailures,
  parseRunRows,
  runRowsOf,
  type InventionRunRow,
} from "./inventionRunJournal.js";

const AT = "2026-11-27T10:00:00.000Z";
const SPEND = { usd: 0.5, runs: 1, input_tokens: 4, output_tokens: 1 };
const row = (patch: Partial<InventionRunRow> = {}): InventionRunRow => ({
  at: AT,
  operation: "dispatch_invention",
  kind: "builder",
  node_id: "1.1",
  attempts: 1,
  ok: true,
  ...patch,
});

describe("inventionRunRowSchema", () => {
  it("accepts a bare row and a row with every optional field", () => {
    const full = row({
      ok: false,
      reason: "tests failed",
      decision_fault: true,
      not_started: true,
      models: ["haiku", "sonnet"],
      usd: 0.25,
    });
    expect(inventionRunRowSchema.parse(row())).toEqual(row());
    expect(inventionRunRowSchema.parse(full)).toEqual(full);
  });

  it.each([
    { at: "yesterday" },
    { operation: "" },
    { kind: "survey" },
    { node_id: "2" },
    { attempts: -1 },
    { attempts: 1.5 },
    { ok: "yes" },
    { reason: "x".repeat(4001) },
    { decision_fault: false },
    { not_started: false },
    { models: Array.from({ length: 9 }, () => "haiku") },
    { usd: -1 },
    { extra: true },
  ])("refuses %j", (patch) => {
    expect(
      inventionRunRowSchema.safeParse({ ...row(), ...patch }).success,
    ).toBe(false);
  });
});

describe("runRowsOf", () => {
  it("charges leaf reviews once, including review-only spend, without confusing critics and builds", () => {
    const review = {
      rounds: 1,
      blocked: 0,
      lenses: [],
      findings: [],
      spend: SPEND,
    };
    const leaf = {
      node_id: "1",
      attempts: 1,
      passed: false,
      review,
      reason: "test failed",
    };
    const rows = runRowsOf("invent", AT, {
      dispatched: [
        { ...leaf, spend: SPEND },
        { ...leaf, node_id: "1.1" },
      ],
      critic: { spend: SPEND, ok: false, reason: "invalid answer" },
    });
    const hardening = runRowsOf("harden_invention", AT, {
      dispatched: [{ node_id: "1", attempts: 1, passed: true, spend: SPEND }],
    });
    expect(rows.map((entry) => entry.usd)).toEqual([1, 0.5, 0.5]);
    const text = [...rows, ...hardening]
      .map((entry) => JSON.stringify(entry))
      .join("\n");
    const read = parseRunRows(text);
    expect(read.skipped).toEqual([]);
    expect(lastFailures(read.rows).get("1")).toBe("test failed");
  });

  it("writes a builder row for a passed leaf, with its models and dollars", () => {
    const rows = runRowsOf("dispatch_invention", AT, {
      dispatched: [
        {
          node_id: "1.1",
          attempts: 2,
          passed: true,
          models: ["haiku", "sonnet"],
          spend: SPEND,
        },
      ],
    });
    expect(rows).toEqual([
      row({ attempts: 2, models: ["haiku", "sonnet"], usd: 0.5 }),
    ]);
  });

  it("keeps the reason and the fault of a failed leaf", () => {
    const [failed] = runRowsOf("dispatch_invention", AT, {
      dispatched: [
        {
          node_id: "1.2",
          attempts: 1,
          passed: false,
          reason: "depends on 1.1, which is not declared",
          decision_fault: true,
        },
      ],
    });
    expect(failed).toEqual(
      row({
        node_id: "1.2",
        ok: false,
        reason: "depends on 1.1, which is not declared",
        decision_fault: true,
      }),
    );
  });

  it("marks a split built by the glue step as glue", () => {
    const [glue] = runRowsOf("dispatch_invention", AT, {
      dispatched: [{ node_id: "1", attempts: 1, passed: true, glue: true }],
    });
    expect(glue).toEqual(row({ kind: "glue", node_id: "1" }));
  });

  it("writes planner rows first: decided is ok, refused keeps its reason", () => {
    const rows = runRowsOf("invent", AT, {
      dispatched: [{ node_id: "1.1", attempts: 1, passed: true }],
      planned: [
        {
          node_id: "1",
          attempts: 1,
          decided: "split",
          model: "opus",
          spend: SPEND,
        },
        { node_id: "1.2", attempts: 2, decided: null, reason: "not JSON" },
      ],
    });
    const planner = { operation: "invent", kind: "planner" } as const;
    expect(rows).toEqual([
      row({ ...planner, node_id: "1", models: ["opus"], usd: 0.5 }),
      row({
        ...planner,
        node_id: "1.2",
        attempts: 2,
        ok: false,
        reason: "not JSON",
      }),
      row({ operation: "invent" }),
    ]);
  });

  it("carries not_started for a planner and a builder that could not start", () => {
    const rows = runRowsOf("invent", AT, {
      planned: [
        { node_id: "1", attempts: 0, decided: null, not_started: true },
      ],
      dispatched: [
        { node_id: "1.1", attempts: 0, passed: false, not_started: true },
      ],
    });
    expect(rows.map((r) => [r.kind, r.ok, r.not_started])).toEqual([
      ["planner", false, true],
      ["builder", false, true],
    ]);
  });

  it("cuts a reason of 5000 characters to 4000 and keeps the last 8 models", () => {
    const models = Array.from({ length: 10 }, (_, index) => `m${index}`);
    const [cut] = runRowsOf("dispatch_invention", AT, {
      dispatched: [
        {
          node_id: "1.1",
          attempts: 10,
          passed: false,
          reason: "x".repeat(5000),
          models,
        },
      ],
    });
    expect(cut?.reason).toHaveLength(4000);
    expect(cut?.reason?.endsWith("x…")).toBe(true);
    expect(cut?.models).toEqual(models.slice(2));
    expect(inventionRunRowSchema.safeParse(cut).success).toBe(true);
  });

  it("leaves models out for an empty list and writes nothing for no entries", () => {
    const [bare] = runRowsOf("dispatch_invention", AT, {
      dispatched: [{ node_id: "1.1", attempts: 1, passed: true, models: [] }],
    });
    expect(bare).toEqual(row());
    expect(runRowsOf("plan_invention", AT, {})).toEqual([]);
  });
});

describe("parseRunRows", () => {
  const line = (patch: object = {}) => JSON.stringify({ ...row(), ...patch });

  it("reads rows in order, passes over blank lines and reads no text as no rows", () => {
    const text = `${line()}\n\n${line({ node_id: "1.2" })}\n`;
    expect(parseRunRows(text)).toEqual({
      rows: [row(), row({ node_id: "1.2" })],
      skipped: [],
    });
    expect(parseRunRows("")).toEqual({ rows: [], skipped: [] });
  });

  it("skips and reports a torn line and a line of another shape", () => {
    const lines = [line(), '{"at":"2026', line({ node_id: "9" }), line()];
    const { rows, skipped } = parseRunRows(lines.join("\n"));
    expect(rows).toHaveLength(2);
    expect(skipped.map((s) => s.line)).toEqual([2, 3]);
    expect(skipped[0]?.reason).toContain("not valid JSON");
    expect(skipped[1]?.reason).toContain('row schema at "node_id"');
  });

  it("drops the keys it does not know, so a newer row still loads", () => {
    const { rows, skipped } = parseRunRows(line({ tokens: 12 }));
    expect(skipped).toEqual([]);
    expect(rows).toEqual([row()]);
  });
});
