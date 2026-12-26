import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { InventionSurveyRow } from "../domain/invention/inventionSurveyJournal.js";
import {
  appendSurveyRow,
  inventionSurveyJournalPath,
  readSurveyRows,
} from "./InventionSurveyJournal.js";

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
const dir = () => createTestTempDirectory("rea-survey-journal-");
const read = async (workspace: string) => {
  const result = await readSurveyRows(workspace, "test");
  if (!result.ok) throw result.error;
  return result.value;
};

describe("survey journal", () => {
  it("appends rows, creating .ia, and reads them back in order", async () => {
    const workspace = await dir();
    const survivors = [{ file: "a.ts", line: 2, operator: "eq-negate" }];
    for (const r of [row(), row({ node_id: "1.2", survivors })]) {
      expect((await appendSurveyRow(workspace, r, "test")).ok).toBe(true);
    }
    const { rows, skipped } = await read(workspace);
    expect(skipped).toEqual([]);
    expect(rows).toEqual([row(), row({ node_id: "1.2", survivors })]);
  });

  it("reads a missing file as no rows", async () => {
    expect(await read(await dir())).toEqual({ rows: [], skipped: [] });
  });

  it("refuses an invalid row without writing", async () => {
    const workspace = await dir();
    const result = await appendSurveyRow(workspace, row({ score: 2 }), "test");
    expect(result.ok).toBe(false);
    expect(await read(workspace)).toEqual({ rows: [], skipped: [] });
  });

  it("skips and reports bad lines but keeps the good ones", async () => {
    const workspace = await dir();
    await appendSurveyRow(workspace, row(), "test");
    await appendFile(
      inventionSurveyJournalPath(workspace),
      'not json\n{"node_id":"9"}\n\n',
    );
    await appendSurveyRow(workspace, row({ node_id: "1.2" }), "test");
    const { rows, skipped } = await read(workspace);
    expect(rows.map((r) => r.node_id)).toEqual(["1.1", "1.2"]);
    expect(skipped.map((s) => s.line)).toEqual([2, 3]);
    expect(skipped[0]?.reason).toContain("not valid JSON");
    expect(skipped[1]?.reason).toContain("row schema");
  });

  it("keeps many concurrent appends whole", async () => {
    const workspace = await dir();
    const survivors = Array.from({ length: 40 }, (_, line) => ({
      file: "src/some/long/path/file.ts",
      line: line + 1,
      operator: "arith-swap",
    }));
    const ids = Array.from({ length: 200 }, (_, i) => i + 1);
    const results = await Promise.all(
      ids.map((id) =>
        appendSurveyRow(workspace, row({ build_id: id, survivors }), "test"),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const text = await readFile(join(workspace, ".ia", "survey.jsonl"), "utf8");
    expect(text.trim().split("\n")).toHaveLength(200);
    const { rows, skipped } = await read(workspace);
    expect(skipped).toEqual([]);
    expect(rows.map((r) => r.build_id).sort((a, b) => a - b)).toEqual(ids);
  });
});
