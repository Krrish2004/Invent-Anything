import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";

import type { InventionRunFaultStore } from "../application/invention/InventionRunFaults.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type { RunFault } from "../domain/invention/inventionRunFault.js";
import {
  faultFileOf,
  recordRunFault,
  takeInventionRunFault,
  writeInventionRunFault,
} from "./InventionRunFaultFile.js";

// The function is bound to its port type once, so the compiler compares the two signatures.
const take: NonNullable<InventionRunFaultStore["takeRunFault"]> =
  takeInventionRunFault;

const OP = "test_operation";
const FAULT: RunFault = {
  class: "provider_limit",
  retry_at: "2026-11-27T15:00:00.000Z",
  detail: "Claude AI usage limit reached|1795791600",
};
const ADMITTED = [
  "1",
  "1.2.1",
  "plan-1.2",
  "review-1.2-contract",
  "panel-1-3",
  "critic",
];
const REFUSED = [
  "",
  "2",
  "1.3",
  "../x",
  "1/../../x",
  "1.2\n",
  "plan-",
  "plan-x",
  "plan-plan-1",
  "review/x",
  "Review-1",
  "builder",
  `review-${"a".repeat(64)}-${"b".repeat(49)}`,
];
const NOT_FAULTS = [
  "not json",
  "",
  "[]",
  "null",
  '{"class":"planner_fault"}',
  JSON.stringify({ ...FAULT, node_id: "1" }),
  JSON.stringify({ class: "provider_limit", retry_at: "3pm" }),
];

const TAKEN = { ok: true, value: FAULT };
const NONE = { ok: true, value: null };
const NOW = new Date("2026-11-27T10:00:00.000Z");
/** claude's output at a usage limit, as this item takes it to be: an error envelope with a result. */
const LIMIT_OUTPUT = JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: true,
  result: "Claude AI usage limit reached|1795791600",
  total_cost_usd: 0,
});
/** Outputs of runs that are the node's own: an answer, no envelope, and errors of the run itself. */
const OWN_OUTPUTS = [
  '{"result":"fake claude built it","total_cost_usd":0.5}',
  "plain text",
  "",
  JSON.stringify({
    subtype: "error_during_execution",
    is_error: true,
    result: "fake builder failure",
  }),
  JSON.stringify({
    subtype: "error_max_budget_usd",
    is_error: true,
    result: "usage limit reached",
  }),
];

const beside = (workspace: string, file: string): string =>
  join(workspace, ".ia", "briefs", file);

/** A workspace with its briefs folder and one brief, as IA leaves it before a run. */
const withBrief = async (name: string) => {
  const workspace = await createTestTempDirectory("rea-run-fault-");
  await mkdir(join(workspace, ".ia", "briefs"), { recursive: true });
  const briefPath = beside(workspace, `${name}.md`);
  await writeFile(briefPath, `brief of ${name}`);
  return { workspace, briefPath };
};

describe("faultFileOf", () => {
  it("replaces the brief's .md with .fault.json", () => {
    expect(faultFileOf("/w/.ia/briefs/1.2.md")).toBe(
      "/w/.ia/briefs/1.2.fault.json",
    );
    expect(faultFileOf("plan-1.md")).toBe("plan-1.fault.json");
    expect(faultFileOf("/w/a.md.md")).toBe("/w/a.md.fault.json");
  });

  it("appends to any other name, so the fault never replaces the brief", () => {
    expect(faultFileOf("/w/brief")).toBe("/w/brief.fault.json");
    expect(faultFileOf("/w/notes.md.txt")).toBe("/w/notes.md.txt.fault.json");
  });
});

describe("writeInventionRunFault", () => {
  it("writes the fault beside the brief and leaves the brief alone", async () => {
    const { workspace, briefPath } = await withBrief("1.2");
    await writeInventionRunFault(briefPath, FAULT);
    const file = beside(workspace, "1.2.fault.json");
    expect(faultFileOf(briefPath)).toBe(file);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(FAULT);
    expect(await readFile(briefPath, "utf8")).toBe("brief of 1.2");
  });

  it("replaces an earlier fault of the same brief", async () => {
    const { workspace, briefPath } = await withBrief("1");
    await writeInventionRunFault(briefPath, FAULT);
    await writeInventionRunFault(briefPath, { class: "provider_error" });
    expect(await take(workspace, "1", OP)).toEqual({
      ok: true,
      value: { class: "provider_error" },
    });
  });

  it("rejects when the brief's folder is missing", async () => {
    const workspace = await createTestTempDirectory("rea-run-fault-");
    const briefPath = join(workspace, "missing", "1.md");
    await expect(writeInventionRunFault(briefPath, FAULT)).rejects.toThrow();
  });
});

describe("recordRunFault", () => {
  it("writes the fault of a limit envelope beside the brief", async () => {
    const { workspace, briefPath } = await withBrief("1.2");
    const output = `noise\n${LIMIT_OUTPUT}\n`;
    const fault = await recordRunFault(briefPath, output, NOW);
    expect(fault).toEqual({
      class: "provider_limit",
      retry_at: new Date(1_795_791_600_000).toISOString(),
      detail: "Claude AI usage limit reached|1795791600",
    });
    const taken = await take(workspace, "1.2", OP);
    expect(taken).toEqual({ ok: true, value: fault });
  });

  it.each(OWN_OUTPUTS)("writes nothing for the output %j", async (output) => {
    const { briefPath } = await withBrief("1");
    expect(await recordRunFault(briefPath, output, NOW)).toBeUndefined();
    expect(existsSync(faultFileOf(briefPath))).toBe(false);
  });

  it("removes the fault file an earlier run on the brief left", async () => {
    const { workspace, briefPath } = await withBrief("plan-1");
    await writeInventionRunFault(briefPath, FAULT);
    const fault = await recordRunFault(briefPath, '{"result":"ok"}', NOW);
    expect(fault).toBeUndefined();
    expect(existsSync(faultFileOf(briefPath))).toBe(false);
    expect(await take(workspace, "plan-1", OP)).toEqual(NONE);
  });

  it("counts a relative retry time from the clock when no time is given", async () => {
    const { briefPath } = await withBrief("1");
    const output = JSON.stringify({
      is_error: true,
      result: "rate limit, try again in 5 minutes",
    });
    const before = Date.now();
    const fault = await recordRunFault(briefPath, output);
    const retryAt = Date.parse(fault?.retry_at ?? "");
    expect(retryAt).toBeGreaterThanOrEqual(before + 300_000);
    expect(retryAt).toBeLessThanOrEqual(Date.now() + 300_000);
  });
});

describe("takeInventionRunFault", () => {
  it("takes a written fault once, then null, and removes the file", async () => {
    const { workspace, briefPath } = await withBrief("1.2");
    await writeInventionRunFault(briefPath, FAULT);
    expect(await take(workspace, "1.2", OP)).toEqual(TAKEN);
    expect(existsSync(faultFileOf(briefPath))).toBe(false);
    expect(await take(workspace, "1.2", OP)).toEqual(NONE);
    expect(await readFile(briefPath, "utf8")).toBe("brief of 1.2");
  });

  it.each(ADMITTED)("takes the fault of the brief %j", async (name) => {
    const { workspace, briefPath } = await withBrief(name);
    await writeInventionRunFault(briefPath, FAULT);
    expect(await take(workspace, name, OP)).toEqual(TAKEN);
  });

  it("is null when the run wrote no fault, also without a briefs folder", async () => {
    const { workspace } = await withBrief("1");
    expect(await take(workspace, "1", OP)).toEqual(NONE);
    const empty = await createTestTempDirectory("rea-run-fault-");
    expect(await take(empty, "1", OP)).toEqual(NONE);
    expect(existsSync(join(empty, ".ia"))).toBe(false);
  });

  it("takes only the file of its own brief", async () => {
    const { workspace, briefPath } = await withBrief("1.1");
    const plan = beside(workspace, "plan-1.1.md");
    await writeInventionRunFault(briefPath, FAULT);
    await writeInventionRunFault(plan, { class: "host_short" });
    expect(await take(workspace, "1.1", OP)).toEqual(TAKEN);
    expect(existsSync(faultFileOf(plan))).toBe(true);
    expect(await take(workspace, "plan-1.1", OP)).toEqual({
      ok: true,
      value: { class: "host_short" },
    });
  });

  it.each(NOT_FAULTS)("drops the file %j as no fault", async (text) => {
    const { workspace, briefPath } = await withBrief("plan-1");
    await writeFile(faultFileOf(briefPath), text);
    expect(await take(workspace, "plan-1", OP)).toEqual(NONE);
    expect(existsSync(faultFileOf(briefPath))).toBe(false);
  });

  it.each(REFUSED)("refuses the brief name %j", async (name) => {
    const workspace = await createTestTempDirectory("rea-run-fault-");
    const refused = await take(workspace, name, OP);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error).toBeInstanceOf(AnalysisInputError);
    expect(refused.error.userMessage).toBe(
      `"${name}" is not an invention brief name.`,
    );
    expect(existsSync(join(workspace, ".ia"))).toBe(false);
  });

  it("names the system error code when the fault file is a directory", async () => {
    const { workspace, briefPath } = await withBrief("critic");
    const file = faultFileOf(briefPath);
    await mkdir(file);
    const refused = await take(workspace, "critic", OP);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error.userMessage).toBe(`Cannot read ${file}: EISDIR`);
  });
});
