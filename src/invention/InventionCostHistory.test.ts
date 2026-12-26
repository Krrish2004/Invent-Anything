import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { EMPTY_COST_HISTORY } from "../domain/invention/inventionCostHistory.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  inventionCostHistoryPath,
  readInventionCostHistory,
  writeInventionCostHistory,
} from "./InventionCostHistory.js";

const history = {
  planner: { usd: 1.2, runs: 2 },
  builder: { usd: 0.4, runs: 1 },
};

const plant = async (workspace: string, text: string) => {
  await mkdir(join(workspace, ".ia"));
  await writeFile(inventionCostHistoryPath(workspace), text, "utf8");
};

const readOf = async (workspace: string) => {
  const result = await readInventionCostHistory(workspace, "op");
  if (!result.ok) throw result.error;
  return result.value;
};

describe("InventionCostHistory", () => {
  it("reads no history without a problem when the file is missing", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await readOf(workspace)).toEqual({ history: EMPTY_COST_HISTORY });
  });

  it("round-trips a history and leaves no temporary file", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await writeInventionCostHistory(workspace, history, "op")).toEqual({
      ok: true,
      value: null,
    });
    expect(await readOf(workspace)).toEqual({ history });
    expect(await readdir(join(workspace, ".ia"))).toEqual(["costs.json"]);
    const text = await readFile(inventionCostHistoryPath(workspace), "utf8");
    expect(JSON.parse(text)).toEqual(history);
  });

  it("reads an old file without builder_by_model and round-trips a new one", async () => {
    const old = await createTestTempDirectory("rea-invention-");
    await plant(old, JSON.stringify(history));
    expect(await readOf(old)).toEqual({ history });
    const next = await createTestTempDirectory("rea-invention-");
    const withModels = {
      ...history,
      builder_by_model: { haiku: { usd: 0.1, runs: 2 } },
    };
    await writeInventionCostHistory(next, withModels, "op");
    expect(await readOf(next)).toEqual({ history: withModels });
  });

  it.each([
    ["{nope", "not valid JSON"],
    [JSON.stringify({ planner: history.planner }), "schema violation"],
  ])(
    "reports a corrupt file (%s) as no history plus a problem",
    async (text, why) => {
      const workspace = await createTestTempDirectory("rea-invention-");
      await plant(workspace, text);
      const read = await readOf(workspace);
      expect(read.history).toEqual(EMPTY_COST_HISTORY);
      expect(read.problem).toContain(why);
      expect(read.problem).toContain("costs.json");
    },
  );

  it("reports an unreadable path as a problem, not a failure", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await mkdir(join(workspace, ".ia", "costs.json"), { recursive: true });
    const read = await readOf(workspace);
    expect(read.history).toEqual(EMPTY_COST_HISTORY);
    expect(read.problem).toContain("cannot read");
  });

  it("replaces a corrupt file atomically", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await plant(workspace, "{nope");
    await writeInventionCostHistory(workspace, history, "op");
    expect(await readOf(workspace)).toEqual({ history });
    expect(await readdir(join(workspace, ".ia"))).toEqual(["costs.json"]);
  });

  it("refuses to write into a missing workspace or an invalid history", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const missing = await writeInventionCostHistory(
      join(workspace, "gone"),
      history,
      "op",
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok)
      expect((missing.error as AnalysisInputError).userMessage).toContain(
        "does not exist",
      );
    const bad = await writeInventionCostHistory(
      workspace,
      { planner: { usd: -1, runs: 0 }, builder: history.builder },
      "op",
    );
    expect(bad.ok).toBe(false);
  });
});
