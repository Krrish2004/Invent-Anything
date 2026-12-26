import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { writeInventionBuildLog } from "./InventionBuildLog.js";

describe("writeInventionBuildLog", () => {
  let workspace = "";
  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), "ia-log-"));
  });
  afterEach(() => rm(workspace, { recursive: true, force: true }));

  it("writes .ia/builds/<node>/attempt-<n>.log and returns its path", async () => {
    const written = await writeInventionBuildLog(
      workspace,
      { nodeId: "1.2", attempt: 2, text: "hello" },
      "op",
    );
    if (!written.ok) throw written.error;
    expect(written.value).toBe(
      join(workspace, ".ia", "builds", "1.2", "attempt-2.log"),
    );
    expect(await readFile(written.value, "utf8")).toBe("hello");
  });

  it("replaces an earlier log of the same attempt", async () => {
    const log = { nodeId: "1", attempt: 1 };
    await writeInventionBuildLog(workspace, { ...log, text: "a" }, "op");
    const again = await writeInventionBuildLog(
      workspace,
      { ...log, text: "b" },
      "op",
    );
    if (!again.ok) throw again.error;
    expect(await readFile(again.value, "utf8")).toBe("b");
  });

  it("refuses a bad node id or attempt", async () => {
    for (const log of [
      { nodeId: "../x", attempt: 1, text: "" },
      { nodeId: "1", attempt: 0, text: "" },
    ])
      expect((await writeInventionBuildLog(workspace, log, "op")).ok).toBe(
        false,
      );
  });

  it("names the error code when the workspace is a file", async () => {
    const file = join(workspace, "file");
    await writeFile(file, "x");
    const log = { nodeId: "1", attempt: 1, text: "t" };
    const result = await writeInventionBuildLog(file, log, "op");
    if (result.ok) throw new Error("expected a refusal");
    const message = (result.error as AnalysisInputError).userMessage ?? "";
    expect(message).toBe(
      `Cannot write build log ${join(file, ".ia", "builds", "1", "attempt-1.log")}: ENOTDIR`,
    );
  });

  it("names the message of an error that has no code", async () => {
    const text = {
      toString: () => {
        throw new Error("no code here");
      },
    } as unknown as string;
    const result = await writeInventionBuildLog(
      workspace,
      { nodeId: "1", attempt: 1, text },
      "op",
    );
    if (result.ok) throw new Error("expected a refusal");
    expect((result.error as AnalysisInputError).userMessage).toMatch(
      /: no code here$/,
    );
  });
});
