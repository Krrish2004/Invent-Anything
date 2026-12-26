import { describe, expect, it } from "vitest";

import {
  inventionSurveyRowSchema,
  latestRows,
  type InventionSurveyRow,
} from "./inventionSurveyJournal.js";

const row = (patch: Partial<InventionSurveyRow> = {}): InventionSurveyRow => ({
  node_id: "1.1",
  build_id: 1,
  at: "2026-01-01T00:00:00Z",
  mutants: 10,
  killed: 9,
  score: 0.9,
  weak: false,
  ...patch,
});

describe("inventionSurveyRowSchema", () => {
  it("accepts a row with and without survivors", () => {
    const full = row({
      survivors: [{ file: "a.ts", line: 3, operator: "eq-negate" }],
    });
    expect(inventionSurveyRowSchema.parse(full)).toEqual(full);
    expect(inventionSurveyRowSchema.parse(row())).toEqual(row());
  });

  it.each([
    { node_id: "2" },
    { build_id: 0 },
    { at: "yesterday" },
    { score: 1.5 },
    { mutants: -1 },
    { extra: true },
    { survivors: [{ file: "a.ts", line: 0, operator: "x" }] },
  ])("refuses %j", (patch) => {
    expect(
      inventionSurveyRowSchema.safeParse({ ...row(), ...patch }).success,
    ).toBe(false);
  });
});

describe("latestRows", () => {
  it("keeps the last row per node and build, in first-seen order", () => {
    const rows = [
      row({ node_id: "1.1", build_id: 1, killed: 1 }),
      row({ node_id: "1.2", build_id: 1 }),
      row({ node_id: "1.1", build_id: 2 }),
      row({ node_id: "1.1", build_id: 1, killed: 7 }),
    ];
    const latest = latestRows(rows);
    expect(latest).toHaveLength(3);
    expect(latest[0]).toMatchObject({ node_id: "1.1", build_id: 1, killed: 7 });
    expect(latest.map((r) => `${r.node_id}#${r.build_id}`)).toEqual([
      "1.1#1",
      "1.2#1",
      "1.1#2",
    ]);
  });

  it("returns nothing for no rows", () => {
    expect(latestRows([])).toEqual([]);
  });
});
