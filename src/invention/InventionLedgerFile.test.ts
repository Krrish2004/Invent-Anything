import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type { InventionLedger } from "../domain/invention/inventionLedger.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  InventionLedgerFile,
  inventionLedgerPath,
} from "./InventionLedgerFile.js";

const rootNode = {
  node_id: "1",
  title: "Root",
  goal: "Invent something",
  knowledge: null,
  decision: null,
  build: null,
};
const ledger: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "demo",
  revision: 1,
  nodes: { "1": rootNode },
};

const plantLedgerText = async (workspace: string, text: string) => {
  await mkdir(join(workspace, ".ia"));
  await writeFile(inventionLedgerPath(workspace), text, "utf8");
};

const expectRefusal = (
  result: Awaited<ReturnType<InventionLedgerFile["read"]>>,
  fragment: string,
) => {
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  const message = (result.error as AnalysisInputError).userMessage ?? "";
  expect(message).toContain(fragment);
  return message;
};

describe("InventionLedgerFile", () => {
  const store = new InventionLedgerFile();

  it("places the ledger under .ia/invention.json", () => {
    expect(inventionLedgerPath("/w")).toBe(join("/w", ".ia", "invention.json"));
  });

  it("reads null before any write", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await store.read(workspace, "op")).toEqual({
      ok: true,
      value: null,
    });
  });

  it("round-trips a written ledger and ends the file with a newline", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await store.write(workspace, ledger, "op")).toEqual({
      ok: true,
      value: null,
    });
    expect(await store.read(workspace, "op")).toEqual({
      ok: true,
      value: ledger,
    });
    const text = await readFile(inventionLedgerPath(workspace), "utf8");
    expect(text).toBe(`${JSON.stringify(ledger, null, 2)}\n`);
  });

  it("overwrites an existing ledger", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await store.write(workspace, ledger, "op");
    const next = { ...ledger, revision: 2 };
    await store.write(workspace, next, "op");
    expect(await store.read(workspace, "op")).toEqual({
      ok: true,
      value: next,
    });
  });

  it("refuses invalid JSON naming the path", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await plantLedgerText(workspace, "{not json");
    expectRefusal(
      await store.read(workspace, "op"),
      inventionLedgerPath(workspace),
    );
  });

  it("refuses a schema-invalid file naming the path", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await plantLedgerText(workspace, JSON.stringify({ ...ledger, version: 2 }));
    expectRefusal(
      await store.read(workspace, "op"),
      inventionLedgerPath(workspace),
    );
  });

  it("refuses a structurally unsound ledger with the first problem", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await plantLedgerText(workspace, JSON.stringify({ ...ledger, nodes: {} }));
    const message = expectRefusal(
      await store.read(workspace, "op"),
      inventionLedgerPath(workspace),
    );
    expect(message).toContain("Root node 1 is missing.");
  });

  it("refuses an unreadable ledger path that is a directory", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await mkdir(inventionLedgerPath(workspace), { recursive: true });
    expectRefusal(
      await store.read(workspace, "op"),
      inventionLedgerPath(workspace),
    );
  });

  it("refuses to write into a missing workspace and creates nothing", async () => {
    const parent = await createTestTempDirectory("rea-invention-");
    const missing = join(parent, "absent");
    const result = await store.write(missing, ledger, "op");
    expectRefusal(result, missing);
    await expect(stat(missing)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a workspace that is a file", async () => {
    const parent = await createTestTempDirectory("rea-invention-");
    const file = join(parent, "file");
    await writeFile(file, "x");
    expectRefusal(await store.write(file, ledger, "op"), file);
  });

  it("names the path and error code when the write fails", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await mkdir(inventionLedgerPath(workspace), { recursive: true });
    const message = expectRefusal(
      await store.write(workspace, ledger, "op"),
      inventionLedgerPath(workspace),
    );
    expect(message).toMatch(/[A-Z]{4,}/u);
  });
});

describe("InventionLedgerFile read cache", () => {
  const counting = () => {
    const reads: string[] = [];
    const store = new InventionLedgerFile(async (path) => {
      reads.push(path);
      return readFile(path, "utf8");
    });
    return { store, reads };
  };

  it("reuses the parsed ledger when the file is unchanged", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await new InventionLedgerFile().write(workspace, ledger, "op");
    const { store, reads } = counting();
    const first = await store.read(workspace, "op");
    const second = await store.read(workspace, "op");
    expect(reads).toHaveLength(1);
    expect(second).toEqual(first);
    expect(second.ok && second.value).toBe(first.ok && first.value);
  });

  it("sees a change made on disk by another writer", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const { store, reads } = counting();
    await store.write(workspace, ledger, "op");
    await store.read(workspace, "op");
    expect(reads).toHaveLength(0);
    const other = { ...ledger, revision: 2, name: "other-writer" };
    await new InventionLedgerFile().write(workspace, other, "op");
    expect(await store.read(workspace, "op")).toEqual({
      ok: true,
      value: other,
    });
    expect(reads).toHaveLength(1);
  });

  it("returns the written ledger after a write without reading the file", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const { store, reads } = counting();
    const next = { ...ledger, revision: 5 };
    await store.write(workspace, next, "op");
    expect(await store.read(workspace, "op")).toEqual({
      ok: true,
      value: next,
    });
    expect(reads).toHaveLength(0);
  });

  it("keeps at most 32 ledgers and evicts the oldest", async () => {
    const { store, reads } = counting();
    const workspaces: string[] = [];
    for (let i = 0; i < 33; i += 1) {
      const workspace = await createTestTempDirectory("rea-invention-");
      workspaces.push(workspace);
      await store.write(workspace, ledger, "op");
    }
    await store.read(workspaces[32] as string, "op");
    expect(reads).toHaveLength(0);
    await store.read(workspaces[0] as string, "op");
    expect(reads).toHaveLength(1);
  });
});
