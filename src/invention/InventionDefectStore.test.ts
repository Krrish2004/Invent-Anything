import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { InventionDefectPorts } from "../application/invention/InventionDefects.js";
import {
  defectId,
  type DefectRow,
} from "../domain/invention/inventionDefects.js";
import {
  appendDefectRows,
  inventionDefectsPath,
  readDefectRows,
} from "./InventionDefectStore.js";

type AppendPort = NonNullable<InventionDefectPorts["appendDefects"]>;
type ReadPort = NonNullable<InventionDefectPorts["readDefects"]>;

/** The adapter under the two port types, so that the compiler compares the signatures. */
const appendPort: AppendPort = appendDefectRows;
const readPort: ReadPort = readDefectRows;

const row = (path: string, patch: Partial<DefectRow> = {}): DefectRow => ({
  at: "2026-11-27T10:00:00.000Z",
  id: defectId("diff", path),
  state: "open",
  finder: "diff",
  case: path,
  kind: "output",
  ...patch,
});
const dir = () => createTestTempDirectory("rea-defect-list-");
const read = async (workspace: string) => {
  const result = await readDefectRows(workspace, "test");
  if (!result.ok) throw result.error;
  return result.value;
};
const append = async (workspace: string, rows: readonly DefectRow[]) => {
  const result = await appendPort(workspace, rows, "test");
  if (!result.ok) throw result.error;
};

describe("defect list", () => {
  it("appends rows, creating .ia, and reads them back in order", async () => {
    const workspace = await dir();
    const staged = row("b.c", { stage: "lower", owner: "1.2", node_id: "1" });
    const closed = row("a.c", { state: "closed", note: "passes now" });
    await append(workspace, [row("a.c"), staged]);
    await append(workspace, [closed]);
    expect(await read(workspace)).toEqual({
      rows: [row("a.c"), staged, closed],
      skipped: [],
    });
    const path = join(workspace, ".ia", "defects.jsonl");
    const text = await readFile(path, "utf8");
    expect(inventionDefectsPath(workspace)).toBe(path);
    expect(text.endsWith("\n")).toBe(true);
    expect(text.split("\n")).toHaveLength(4);
  });

  it("reads a missing file as no rows, through the port too", async () => {
    const workspace = await dir();
    expect(await read(workspace)).toEqual({ rows: [], skipped: [] });
    const ported = await readPort(workspace, "test");
    expect(ported.ok && ported.value.rows).toEqual([]);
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
    const rows = [row("a.c"), row("b.c", { owner: "9" })];
    const result = await appendDefectRows(workspace, rows, "test");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.userMessage).toContain('row 2 is invalid at "owner"');
    expect(await read(workspace)).toEqual({ rows: [], skipped: [] });
  });

  it("skips and reports bad lines but keeps the good ones", async () => {
    const workspace = await dir();
    await append(workspace, [row("a.c")]);
    await appendFile(
      inventionDefectsPath(workspace),
      'not json\n{"finder":"lint"}\n\n',
    );
    await append(workspace, [row("b.c")]);
    const { rows, skipped } = await read(workspace);
    expect(rows.map((each) => each.case)).toEqual(["a.c", "b.c"]);
    expect(skipped.map((each) => each.line)).toEqual([2, 3]);
    expect(skipped[0]?.reason).toContain("not valid JSON");
    expect(skipped[1]?.reason).toContain("row schema");
  });

  it("starts a new line after a torn last line, so the next row survives", async () => {
    const workspace = await dir();
    await append(workspace, [row("a.c")]);
    await appendFile(inventionDefectsPath(workspace), '{"at":"2026-11');
    await append(workspace, [row("b.c")]);
    const { rows, skipped } = await read(workspace);
    expect(rows.map((each) => each.case)).toEqual(["a.c", "b.c"]);
    expect(skipped.map((each) => each.line)).toEqual([2]);
  });

  it("appends to an empty list file without a blank first line", async () => {
    const workspace = await dir();
    await mkdir(join(workspace, ".ia"));
    await writeFile(inventionDefectsPath(workspace), "");
    await append(workspace, [row("a.c")]);
    const text = await readFile(inventionDefectsPath(workspace), "utf8");
    expect(text).toBe(`${JSON.stringify(row("a.c"))}\n`);
  });

  it("fails without throwing when the list cannot be read or written", async () => {
    const workspace = await dir();
    await mkdir(inventionDefectsPath(workspace), { recursive: true });
    const readBack = await readDefectRows(workspace, "test");
    expect(readBack.ok).toBe(false);
    if (!readBack.ok)
      expect(readBack.error.userMessage).toContain("Cannot read defect list");
    const appended = await appendDefectRows(workspace, [row("a.c")], "test");
    expect(appended.ok).toBe(false);
    if (!appended.ok)
      expect(appended.error.userMessage).toContain("Cannot append to defect");
  });
});
