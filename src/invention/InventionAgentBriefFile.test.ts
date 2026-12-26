import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";

import type { InventionAgentStore } from "../application/invention/InventionAgentRun.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  takeInventionAgentAnswer,
  takeInventionAgentCost,
  writeInventionAgentBrief,
} from "./InventionAgentBriefFile.js";

// Each function is bound to its port type once, so the compiler compares the two signatures.
const write: NonNullable<InventionAgentStore["writeAgentBrief"]> =
  writeInventionAgentBrief;
const takeAnswer: NonNullable<InventionAgentStore["takeAgentAnswer"]> =
  takeInventionAgentAnswer;
const takeCost: NonNullable<InventionAgentStore["takeAgentCost"]> =
  takeInventionAgentCost;

const OP = "test_operation";
const SPEND = { usd: 0.5, runs: 1, input_tokens: 7, output_tokens: 3 };
const ACCEPTED = [
  "review-1.2-contract",
  "review-1.2",
  "refute-1",
  "panel-1-3",
  "judge-1.1",
  "critic",
];
const REFUSED = [
  "1.2",
  "plan-1",
  "review/x",
  "",
  "review-",
  "review-1.2-contract-again",
  "Review-1",
  "review-1\n",
  "review-a b",
  "../critic",
  "critic.md",
];
const BAD_COSTS = [
  '{"usd":-1}',
  JSON.stringify({ ...SPEND, model: "opus" }),
  "not json",
  "",
];

const beside = (workspace: string, file: string): string =>
  join(workspace, ".ia", "briefs", file);

/** Write a file beside the briefs, as an agent or its wrapper does. */
const put = async (workspace: string, file: string, text: string) => {
  await mkdir(join(workspace, ".ia", "briefs"), { recursive: true });
  await writeFile(beside(workspace, file), text);
};

describe("writeInventionAgentBrief", () => {
  it("writes the brief under .ia/briefs and returns its absolute path", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const path = beside(workspace, "review-1.2-contract.md");
    const written = await write(workspace, "review-1.2-contract", "hello", OP);
    expect(written).toEqual({ ok: true, value: path });
    expect(await readFile(path, "utf8")).toBe("hello");
  });

  it("replaces an earlier brief of the same name", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    await write(workspace, "critic", "one", OP);
    await write(workspace, "critic", "two", OP);
    expect(await readFile(beside(workspace, "critic.md"), "utf8")).toBe("two");
  });

  it.each(ACCEPTED)("accepts the name %j", async (name) => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const written = await write(workspace, name, `brief of ${name}`, OP);
    if (!written.ok) throw written.error;
    expect(written.value).toBe(beside(workspace, `${name}.md`));
    expect(await readFile(written.value, "utf8")).toBe(`brief of ${name}`);
  });

  it("accepts a name of 120 characters and refuses a longer one", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const longest = `review-${"a".repeat(64)}-${"b".repeat(48)}`;
    expect(longest).toHaveLength(120);
    expect((await write(workspace, longest, "x", OP)).ok).toBe(true);
    const longer = await write(workspace, `${longest}b`, "x", OP);
    if (longer.ok) throw new Error("expected a refusal");
    expect(longer.error.userMessage).toBe(
      `"${longest}b" is not an agent brief name.`,
    );
  });

  it("names the system error code when a path component is a file", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const blocker = join(workspace, "blocker");
    await writeFile(blocker, "x");
    const refused = await write(blocker, "critic", "hello", OP);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error.userMessage).toBe(
      `Cannot write brief ${beside(blocker, "critic.md")}: ENOTDIR`,
    );
  });
});

describe("agent brief names", () => {
  it.each(REFUSED)("refuses the name %j in every function", async (name) => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const results = [
      await write(workspace, name, "x", OP),
      await takeAnswer(workspace, name, OP),
      await takeCost(workspace, name, OP),
    ];
    for (const result of results) {
      if (result.ok) throw new Error("expected a refusal");
      expect(result.error).toBeInstanceOf(AnalysisInputError);
      expect(result.error.userMessage).toBe(
        `"${name}" is not an agent brief name.`,
      );
    }
    expect(existsSync(join(workspace, ".ia"))).toBe(false);
  });

  it("never touches a builder or planner brief", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    await put(workspace, "1.2.md", "builder brief");
    await put(workspace, "plan-1.answer.json", "{}");
    await put(workspace, "plan-1.cost.json", JSON.stringify(SPEND));
    expect((await write(workspace, "1.2", "x", OP)).ok).toBe(false);
    expect((await takeAnswer(workspace, "plan-1", OP)).ok).toBe(false);
    expect((await takeCost(workspace, "plan-1", OP)).ok).toBe(false);
    expect(await readFile(beside(workspace, "1.2.md"), "utf8")).toBe(
      "builder brief",
    );
    expect(existsSync(beside(workspace, "plan-1.answer.json"))).toBe(true);
    expect(existsSync(beside(workspace, "plan-1.cost.json"))).toBe(true);
  });
});

describe("takeInventionAgentAnswer", () => {
  it("is null when the agent wrote no answer", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    expect(await takeAnswer(workspace, "critic", OP)).toEqual({
      ok: true,
      value: null,
    });
  });

  it("returns the answer once, then null, and removes the file", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const answer = '{"decision":{"kind":"buildable"}}';
    await put(workspace, "judge-1.1.answer.json", answer);
    await put(workspace, "judge-1.answer.json", "another judge");
    expect(await takeAnswer(workspace, "judge-1.1", OP)).toEqual({
      ok: true,
      value: answer,
    });
    expect(existsSync(beside(workspace, "judge-1.1.answer.json"))).toBe(false);
    expect(await takeAnswer(workspace, "judge-1.1", OP)).toEqual({
      ok: true,
      value: null,
    });
    expect(existsSync(beside(workspace, "judge-1.answer.json"))).toBe(true);
  });

  it("names the system error code when the answer is a directory", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const answer = beside(workspace, "critic.answer.json");
    await mkdir(answer, { recursive: true });
    const refused = await takeAnswer(workspace, "critic", OP);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error.userMessage).toBe(`Cannot read ${answer}: EISDIR`);
  });
});

describe("takeInventionAgentCost", () => {
  it("is null when the run wrote no cost", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    expect(await takeCost(workspace, "refute-1", OP)).toEqual({
      ok: true,
      value: null,
    });
  });

  it("returns the spend once, then null", async () => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    await put(workspace, "review-1.2.cost.json", JSON.stringify(SPEND));
    expect(await takeCost(workspace, "review-1.2", OP)).toEqual({
      ok: true,
      value: SPEND,
    });
    expect(await takeCost(workspace, "review-1.2", OP)).toEqual({
      ok: true,
      value: null,
    });
  });

  it.each(BAD_COSTS)("refuses and removes the cost file %j", async (text) => {
    const workspace = await createTestTempDirectory("rea-agent-brief-");
    const cost = beside(workspace, "panel-1-3.cost.json");
    await put(workspace, "panel-1-3.cost.json", text);
    const refused = await takeCost(workspace, "panel-1-3", OP);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error).toBeInstanceOf(AnalysisInputError);
    expect(refused.error.userMessage).toBe(
      `${cost} is not a valid spend record.`,
    );
    expect(existsSync(cost)).toBe(false);
  });
});
