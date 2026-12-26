import {
  appendFile,
  readdir,
  readFile,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type { InventionCatalogEntry } from "../domain/invention/inventionCatalog.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  appendInventionCatalog,
  readInventionCatalog,
} from "./InventionCatalogFile.js";

const entry = (id: string): InventionCatalogEntry => ({
  entry_id: id.repeat(64).slice(0, 64),
  invention: "demo",
  node_id: "1.1",
  title: "Parser",
  goal: "Parse things",
  interface: "parse(text)",
  files: [{ path: "src/a.ts", sha256: "a".repeat(64), loc: 10 }],
  test_command: ["npm", "test"],
  workspace: "/w",
  published_at: "2026-01-01T00:00:00Z",
});

const refusal = (result: { ok: boolean; error?: unknown }): string => {
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  return (result.error as AnalysisInputError).userMessage ?? "";
};

/** True for a refusal that says the request itself fits the input contract. */
const fitsContract = (result: { ok: boolean; error?: unknown }): boolean =>
  !result.ok && (result.error as AnalysisInputError).conformsToInputContract;

const words = (count: number) =>
  Array.from({ length: count }, (_, index) => `w${index}`);

describe("InventionCatalogFile", () => {
  it("reads an empty catalog when the file is missing", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    expect(await readInventionCatalog(join(dir, "c.jsonl"), "op")).toEqual({
      ok: true,
      value: [],
    });
  });

  it("creates the parent directory and appends in order", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "deep", "shared", "c.jsonl");
    expect((await appendInventionCatalog(path, [entry("a")], "op")).ok).toBe(
      true,
    );
    await appendInventionCatalog(path, [entry("b"), entry("c")], "op");
    const read = await readInventionCatalog(path, "op");
    expect(read).toEqual({
      ok: true,
      value: [entry("a"), entry("b"), entry("c")],
    });
    expect((await readFile(path, "utf8")).split("\n")).toHaveLength(4);
  });

  it("appends nothing for an empty list", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    expect(await appendInventionCatalog(path, [], "op")).toEqual({
      ok: true,
      value: null,
    });
    expect(await readInventionCatalog(path, "op")).toEqual({
      ok: true,
      value: [],
    });
  });

  it("requires an absolute path that is not a directory", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    expect(
      refusal(await appendInventionCatalog("rel.jsonl", [entry("a")], "op")),
    ).toContain("absolute");
    expect(refusal(await readInventionCatalog("rel.jsonl", "op"))).toContain(
      "absolute",
    );
    expect(
      refusal(await appendInventionCatalog(dir, [entry("a")], "op")),
    ).toContain("directory");
    expect(refusal(await readInventionCatalog(dir, "op"))).toContain(
      "directory",
    );
    // A bad path is the caller's to correct: it keeps the contract advice.
    const relative = await readInventionCatalog("rel.jsonl", "op");
    expect(fitsContract(relative)).toBe(false);
  });

  it("refuses invalid entries before writing anything", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    const bad = { ...entry("b"), entry_id: "short" };
    expect(
      refusal(await appendInventionCatalog(path, [entry("a"), bad], "op")),
    ).toContain("entry 2");
    expect(await readInventionCatalog(path, "op")).toEqual({
      ok: true,
      value: [],
    });
  });

  it("names the line of a bad record", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    await appendInventionCatalog(path, [entry("a")], "op");
    await appendFile(path, "{nope\n", "utf8");
    expect(refusal(await readInventionCatalog(path, "op"))).toContain(
      "line 2 is not valid JSON",
    );
    await writeFile(path, `${JSON.stringify({ ...entry("a"), x: 1 })}\n`);
    expect(refusal(await readInventionCatalog(path, "op"))).toContain(
      "line 1 does not match the catalog schema",
    );
  });
});

describe("InventionCatalogFile test command length", () => {
  it("appends and reads back a test command as long as a build may record", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    const long = { ...entry("a"), test_command: words(2048) };
    expect(
      (await appendInventionCatalog(path, [long, entry("b")], "op")).ok,
    ).toBe(true);
    expect(await readInventionCatalog(path, "op")).toEqual({
      ok: true,
      value: [long, entry("b")],
    });
    const longer = { ...entry("c"), test_command: words(2049) };
    expect(
      refusal(await appendInventionCatalog(path, [longer], "op")),
    ).toContain('entry 1 does not match the catalog schema at "test_command"');
  });

  it("reads a line written by an older version", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    // Up to IA v21 a line held at most 64 command words, and a leaf that pins
    // existing software was published with no files.
    const old = { ...entry("a"), files: [], test_command: words(64) };
    await writeFile(path, `${JSON.stringify(old)}\n`, "utf8");
    expect(await readInventionCatalog(path, "op")).toEqual({
      ok: true,
      value: [old],
    });
  });
});

describe("InventionCatalogFile size limit", () => {
  it("refuses an append that would pass maxBytes and keeps the file's bytes", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    await appendInventionCatalog(path, [entry("a")], "op");
    const before = await readFile(path, "utf8");
    const size = Buffer.byteLength(before, "utf8");
    // entry("b") takes as many bytes as entry("a"): one byte short of two lines.
    const refused = await appendInventionCatalog(
      path,
      [entry("b")],
      "op",
      2 * size - 1,
    );
    const message = refusal(refused);
    // The request was valid: the caller is not sent to re-read the schema.
    expect(fitsContract(refused)).toBe(true);
    expect(message).toContain(`holds ${size} bytes`);
    expect(message).toContain(`would pass the limit of ${2 * size - 1} bytes`);
    expect(message).toContain("could then not be read");
    expect(message).toContain("Publish to a new catalog file");
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("appends up to exactly maxBytes, and the file still reads", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    await appendInventionCatalog(path, [entry("a")], "op");
    const size = (await stat(path)).size;
    expect(
      (await appendInventionCatalog(path, [entry("b")], "op", 2 * size)).ok,
    ).toBe(true);
    expect(await readInventionCatalog(path, "op", 2 * size)).toEqual({
      ok: true,
      value: [entry("a"), entry("b")],
    });
  });

  it("refuses entries that alone pass maxBytes and creates nothing", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "deep", "c.jsonl");
    const refused = await appendInventionCatalog(path, [entry("a")], "op", 10);
    const message = refusal(refused);
    expect(fitsContract(refused)).toBe(true);
    expect(message).toContain("more than the 10 bytes");
    expect(message).not.toContain("new catalog file");
    expect(await readdir(dir)).toEqual([]);
  });

  it("refuses a read over maxBytes", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    await appendInventionCatalog(path, [entry("a")], "op");
    const size = (await stat(path)).size;
    const over = await readInventionCatalog(path, "op", size - 1);
    expect(refusal(over)).toContain(`exceeds ${size - 1} bytes`);
    expect(fitsContract(over)).toBe(true);
    expect((await readInventionCatalog(path, "op", size)).ok).toBe(true);
  });

  it("holds both limits at 16 MiB when none is given", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = join(dir, "c.jsonl");
    const limit = 16 * 1024 * 1024;
    // truncate sets the size and writes no data: the file is one hole.
    await writeFile(path, "", "utf8");
    await truncate(path, limit);
    expect(
      refusal(await appendInventionCatalog(path, [entry("a")], "op")),
    ).toContain("would pass the limit of 16 MiB");
    expect((await stat(path)).size).toBe(limit);
    await truncate(path, limit + 1);
    expect(refusal(await readInventionCatalog(path, "op"))).toContain(
      "exceeds 16 MiB",
    );
  });
});
