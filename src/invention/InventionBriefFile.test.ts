import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  takeInventionPlanAnswer,
  takeInventionRunCost,
  writeInventionBrief,
} from "./InventionBriefFile.js";

let workspace = "";
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "ia-brief-"));
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("writeInventionBrief", () => {
  it("names the system error code when a path component is a file", async () => {
    const blocker = join(workspace, "blocker");
    await writeFile(blocker, "x");
    const result = await writeInventionBrief(blocker, "1.2", "hello", "op");
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.userMessage).toBe(
      `Cannot write brief ${join(blocker, ".ia", "briefs", "1.2.md")}: ENOTDIR`,
    );
  });

  it("writes the brief under .ia/briefs and returns its absolute path", async () => {
    const result = await writeInventionBrief(workspace, "1.2", "hello", "op");
    expect(result).toEqual({
      ok: true,
      value: join(workspace, ".ia", "briefs", "1.2.md"),
    });
    expect(await readFile(join(workspace, ".ia/briefs/1.2.md"), "utf8")).toBe(
      "hello",
    );
  });

  it("replaces an earlier brief", async () => {
    await writeInventionBrief(workspace, "1", "one", "op");
    await writeInventionBrief(workspace, "1", "two", "op");
    expect(await readFile(join(workspace, ".ia/briefs/1.md"), "utf8")).toBe(
      "two",
    );
  });

  it.each(["../x", "1/../../x", "", "2", "1.3", "/etc/passwd"])(
    "refuses the node id %j",
    async (id) => {
      const result = await writeInventionBrief(workspace, id, "x", "op");
      expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    },
  );

  it("refuses when the workspace cannot hold the file", async () => {
    const result = await writeInventionBrief(
      join(workspace, ".ia-nope", "\0bad"),
      "1",
      "x",
      "op",
    );
    expect(result.ok).toBe(false);
  });
});

describe("planning briefs", () => {
  it("writes plan-<node> briefs beside build briefs and refuses other names", async () => {
    const plan = await writeInventionBrief(workspace, "plan-1.2", "p", "op");
    expect(plan).toEqual({
      ok: true,
      value: join(workspace, ".ia", "briefs", "plan-1.2.md"),
    });
    expect((await writeInventionBrief(workspace, "plan-x", "p", "op")).ok).toBe(
      false,
    );
  });

  it("takes a planner's long answer once", async () => {
    const empty = await takeInventionPlanAnswer(workspace, "1", "op");
    expect(empty).toEqual({ ok: true, value: null });
    await writeInventionBrief(workspace, "1", "b", "op");
    await writeFile(join(workspace, ".ia/briefs/plan-1.answer.json"), "{}");
    expect(await takeInventionPlanAnswer(workspace, "1", "op")).toEqual({
      ok: true,
      value: "{}",
    });
    expect(await takeInventionPlanAnswer(workspace, "1", "op")).toEqual({
      ok: true,
      value: null,
    });
    expect((await takeInventionPlanAnswer(workspace, "../x", "op")).ok).toBe(
      false,
    );
  });
});

describe("failure reporting", () => {
  afterEach(() => {
    vi.doUnmock("write-file-atomic");
    vi.doUnmock("node:fs/promises");
    vi.resetModules();
  });

  const writeFailingWith = async (thrown: unknown) => {
    vi.resetModules();
    vi.doMock("write-file-atomic", () => ({
      default: () => Promise.reject(thrown),
    }));
    const module = await import("./InventionBriefFile.js");
    const dir = await createTestTempDirectory("ia-brief-fail-");
    const result = await module.writeInventionBrief(dir, "1", "x", "op");
    if (result.ok) throw new Error("expected a refusal");
    return {
      dir,
      message: result.error.userMessage,
    };
  };

  it("reports the message of an error that has no code", async () => {
    const { dir, message } = await writeFailingWith(new Error("disk on fire"));
    expect(message).toBe(
      `Cannot write brief ${join(dir, ".ia", "briefs", "1.md")}: disk on fire`,
    );
  });

  it("reports a thrown string as text", async () => {
    const { dir, message } = await writeFailingWith("plain failure");
    expect(message).toBe(
      `Cannot write brief ${join(dir, ".ia", "briefs", "1.md")}: plain failure`,
    );
  });

  it("reports the code of an object that carries one", async () => {
    const { dir, message } = await writeFailingWith({ code: "EWHATEVER" });
    expect(message).toBe(
      `Cannot write brief ${join(dir, ".ia", "briefs", "1.md")}: EWHATEVER`,
    );
  });

  it("reports null as text", async () => {
    const { dir, message } = await writeFailingWith(null);
    expect(message).toBe(
      `Cannot write brief ${join(dir, ".ia", "briefs", "1.md")}: null`,
    );
  });

  it("names the code when taking an answer from a directory", async () => {
    const dir = await createTestTempDirectory("ia-brief-eisdir-");
    const answer = join(dir, ".ia", "briefs", "plan-1.answer.json");
    await mkdir(answer, { recursive: true });
    const result = await takeInventionPlanAnswer(dir, "1", "op");
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.userMessage).toBe(`Cannot read ${answer}: EISDIR`);
  });

  it("succeeds when the answer vanishes between read and removal", async () => {
    vi.resetModules();
    vi.doMock("node:fs/promises", async (importActual) => ({
      ...(await importActual<typeof import("node:fs/promises")>()),
      readFile: () => Promise.resolve("{}"),
    }));
    const module = await import("./InventionBriefFile.js");
    const dir = await createTestTempDirectory("ia-brief-vanish-");
    expect(await module.takeInventionPlanAnswer(dir, "1", "op")).toEqual({
      ok: true,
      value: "{}",
    });
  });

  it("removes the answer file after a successful take", async () => {
    const dir = await createTestTempDirectory("ia-brief-taken-");
    const answer = join(dir, ".ia", "briefs", "plan-1.answer.json");
    await mkdir(join(dir, ".ia", "briefs"), { recursive: true });
    await writeFile(answer, "{}");
    await takeInventionPlanAnswer(dir, "1", "op");
    await expect(readFile(answer)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("takeInventionRunCost", () => {
  const spend = { usd: 0.5, runs: 1, input_tokens: 7, output_tokens: 3 };
  const costPath = (id: string) =>
    join(workspace, ".ia/briefs", `${id}.cost.json`);

  it("reads and removes the cost file", async () => {
    await mkdir(join(workspace, ".ia/briefs"), { recursive: true });
    await writeFile(costPath("plan-1.2"), JSON.stringify(spend));
    expect(await takeInventionRunCost(workspace, "plan-1.2", "op")).toEqual({
      ok: true,
      value: spend,
    });
    expect(await takeInventionRunCost(workspace, "plan-1.2", "op")).toEqual({
      ok: true,
      value: null,
    });
  });

  it("is null when absent and refuses a bad id or a malformed file", async () => {
    expect(await takeInventionRunCost(workspace, "1", "op")).toEqual({
      ok: true,
      value: null,
    });
    expect((await takeInventionRunCost(workspace, "../x", "op")).ok).toBe(
      false,
    );
    await mkdir(join(workspace, ".ia/briefs"), { recursive: true });
    await writeFile(costPath("2"), '{"usd":-1}');
    expect((await takeInventionRunCost(workspace, "2", "op")).ok).toBe(false);
  });
});
