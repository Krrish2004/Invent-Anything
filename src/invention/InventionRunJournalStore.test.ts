import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { InventionRunRow } from "../domain/invention/inventionRunJournal.js";
import {
  appendRunRows,
  inventionRunJournalPath,
  readRunRows,
} from "./InventionRunJournalStore.js";

const row = (patch: Partial<InventionRunRow> = {}): InventionRunRow => ({
  at: "2026-11-27T10:00:00.000Z",
  operation: "dispatch_invention",
  kind: "builder",
  node_id: "1.1",
  attempts: 1,
  ok: true,
  ...patch,
});
const dir = () => createTestTempDirectory("rea-run-journal-");
const read = async (workspace: string) => {
  const result = await readRunRows(workspace, "test");
  if (!result.ok) throw result.error;
  return result.value;
};
const append = async (workspace: string, rows: readonly InventionRunRow[]) => {
  const result = await appendRunRows(workspace, rows, "test");
  if (!result.ok) throw result.error;
};

describe("run journal", () => {
  it("appends rows, creating .ia, and reads them back in order", async () => {
    const workspace = await dir();
    const failed = row({ node_id: "1.2", ok: false, reason: "tests failed" });
    await append(workspace, [row(), failed]);
    await append(workspace, [row({ kind: "glue", node_id: "1", usd: 0.5 })]);
    expect(await read(workspace)).toEqual({
      rows: [row(), failed, row({ kind: "glue", node_id: "1", usd: 0.5 })],
      skipped: [],
    });
    const text = await readFile(join(workspace, ".ia", "runs.jsonl"), "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.split("\n")).toHaveLength(4);
  });

  it("reads a missing file as no rows", async () => {
    expect(await read(await dir())).toEqual({ rows: [], skipped: [] });
  });

  it("writes nothing for no rows", async () => {
    const workspace = await dir();
    await append(workspace, []);
    await expect(stat(join(workspace, ".ia"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("refuses the whole call for one invalid row, naming it", async () => {
    const workspace = await dir();
    const result = await appendRunRows(
      workspace,
      [row(), row({ usd: -1 })],
      "test",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.userMessage).toContain('row 2 is invalid at "usd"');
    expect(await read(workspace)).toEqual({ rows: [], skipped: [] });
  });

  it("skips and reports bad lines but keeps the good ones", async () => {
    const workspace = await dir();
    await append(workspace, [row()]);
    await appendFile(
      inventionRunJournalPath(workspace),
      'not json\n{"node_id":"9"}\n\n',
    );
    await append(workspace, [row({ node_id: "1.2" })]);
    const { rows, skipped } = await read(workspace);
    expect(rows.map((r) => r.node_id)).toEqual(["1.1", "1.2"]);
    expect(skipped.map((s) => s.line)).toEqual([2, 3]);
    expect(skipped[0]?.reason).toContain("not valid JSON");
    expect(skipped[1]?.reason).toContain("row schema");
  });

  it("starts a new line after a torn last line, so the next row survives", async () => {
    const workspace = await dir();
    await append(workspace, [row()]);
    await appendFile(inventionRunJournalPath(workspace), '{"at":"2026-11');
    await append(workspace, [row({ node_id: "1.2" })]);
    const { rows, skipped } = await read(workspace);
    expect(rows.map((r) => r.node_id)).toEqual(["1.1", "1.2"]);
    expect(skipped.map((s) => s.line)).toEqual([2]);
  });

  it("appends to an empty journal file without a blank first line", async () => {
    const workspace = await dir();
    await mkdir(join(workspace, ".ia"));
    await writeFile(inventionRunJournalPath(workspace), "");
    await append(workspace, [row()]);
    const text = await readFile(inventionRunJournalPath(workspace), "utf8");
    expect(text).toBe(`${JSON.stringify(row())}\n`);
  });

  it("fails without throwing when the journal cannot be read or written", async () => {
    const workspace = await dir();
    await mkdir(inventionRunJournalPath(workspace), { recursive: true });
    const readBack = await readRunRows(workspace, "test");
    expect(readBack.ok).toBe(false);
    if (!readBack.ok)
      expect(readBack.error.userMessage).toContain("Cannot read run journal");
    const appended = await appendRunRows(workspace, [row()], "test");
    expect(appended.ok).toBe(false);
    if (!appended.ok)
      expect(appended.error.userMessage).toContain("Cannot append to run");
  });

  it("keeps many concurrent appends whole", async () => {
    const workspace = await dir();
    const reason = "a failure reason ".repeat(120);
    const calls = Array.from({ length: 100 }, (_, index) => index);
    await Promise.all(
      calls.map((call) =>
        append(workspace, [
          row({ attempts: call, ok: false, reason }),
          row({ attempts: call, node_id: "1.2" }),
        ]),
      ),
    );
    const { rows, skipped } = await read(workspace);
    expect(skipped).toEqual([]);
    expect(rows).toHaveLength(200);
    const attempts = rows
      .filter((r) => r.node_id === "1.2")
      .map((r) => r.attempts);
    expect(attempts.sort((a, b) => a - b)).toEqual(calls);
  });
});
