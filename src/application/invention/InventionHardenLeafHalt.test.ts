import { describe, expect, it, vi } from "vitest";
import { NO_SPEND } from "../../domain/invention/inventionSpend.js";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { hardenSetup, ran, refused } from "./InventionHardenLeaf.fixture.js";
import { strengthenLeaf } from "./InventionHardenLeaf.js";
import { judgeStrengthening } from "./InventionHardenLeafAttempt.js";
import {
  edits,
  job,
  startedRun,
  withPorts,
  write,
} from "./InventionHardenLeafJob.fixture.js";

const DONE = ok(ran(0));
const NO_TEST = "The builder changed no test file.";
const UNLISTED =
  "IA could not list the workspace's files, so files a builder created may remain.";
const SPEND = { usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 20 };

/** The fake workspace, the real submit behind a spy, and a run prepared with both. */
const setup = async () => {
  const fake = await hardenSetup();
  const submit = vi.fn(submitBuildInWorkspace);
  const run = await startedRun(fake.context, submit);
  return { ...fake, submit, run };
};

/** A fake workspace whose snapshot sees no change and restores as the function says. */
const withRestore = (restore: (only?: readonly string[]) => unknown) =>
  hardenSetup({
    probe: {
      snapshotFiles: async () => ok({ restore, changed: async () => ok([]) }),
    },
  });

describe("judgeStrengthening when the attempts must halt", () => {
  it("halts on unrelated writes after restoring the protected source", async () => {
    const { run, submit, files, testRuns } = await setup();
    write(files, {
      "a.ts": "hacked\n",
      "notes.md": "n\n",
      "a.test.ts": "stronger\n",
    });
    const judged = await judgeStrengthening(run, DONE);
    expect(judged).toEqual({
      failed: "IA left unattributed files in place: notes.md",
      halt: true,
      restored: ["a.ts"],
      removed: [],
    });
    expect(files.get("notes.md")).toBe("n\n");
    // The rule is not in force, so the tests are neither tried nor submitted.
    expect(testRuns).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });

  it("halts when the workspace can no longer be listed", async () => {
    const { run, submit, files, context, testRuns } = await setup();
    const blind = withPorts(context, {
      probe: { listFiles: async () => refused("git is missing") },
    });
    write(files, { "a.ts": "hacked\n", "a.test.ts": "stronger\n" });
    const judged = await judgeStrengthening({ ...run, context: blind }, DONE);
    expect(judged).toEqual({
      failed: UNLISTED,
      halt: true,
      restored: ["a.ts"],
      removed: [],
    });
    expect(testRuns).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });

  it("halts after a clean run that left nothing to keep or to undo", async () => {
    const { run, files } = await setup();
    const said = ok(ran(0, "Equivalent: a.ts:3"));
    const failed = `${NO_TEST}\nEquivalent: a.ts:3`;
    expect(await judgeStrengthening(run, said)).toEqual({
      failed,
      halt: true,
      restored: [],
      removed: [],
    });
    // A run that changed a source file is told so in the next brief and may try again.
    write(files, { "a.ts": "hacked\n" });
    const undone = await judgeStrengthening(run, said);
    expect(undone).toEqual({ failed, restored: ["a.ts"], removed: [] });
  });
});

describe("strengthenLeaf across its attempts", () => {
  it("checks the budget again before a paid retry of the same leaf", async () => {
    const fake = await hardenSetup();
    fake.script.costs.push(null, SPEND);
    fake.script.builders.push(edits({ "a.test.ts": "wrong\n" }));
    fake.script.tests.push(ran(1, "1 failed"));
    const result = await strengthenLeaf(
      fake.context,
      job({ budget: { maxUsd: 0.5, spent: NO_SPEND } }),
    );
    expect(result).toMatchObject({
      attempts: 1,
      strengthened: false,
      spend: SPEND,
    });
    expect(result.reason).toContain("max_usd");
    expect(fake.builderRuns).toHaveLength(1);
    expect(fake.files.get("a.test.ts")).not.toBe("wrong\n");
  });

  it("keeps the spend and rolls back a builder stalled by its provider", async () => {
    const fake = await hardenSetup();
    fake.script.costs.push(null, SPEND);
    fake.script.builders.push((files) => {
      write(files, { "a.test.ts": "partial\n" });
      return ok(ran(1, "rate limited"));
    });
    const fault = {
      class: "provider_limit",
      retry_at: "2100-01-01T00:00:00Z",
    } as const;
    const takeRunFault = vi
      .fn()
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce(ok(fault));
    const context = withPorts(fake.context, { store: { takeRunFault } });
    expect(await strengthenLeaf(context, job())).toMatchObject({
      attempts: 0,
      strengthened: false,
      spend: SPEND,
      stalled: fault,
    });
    expect(fake.builderRuns).toHaveLength(1);
    expect(fake.testRuns).toEqual([]);
    expect(fake.files.get("a.test.ts")).not.toBe("partial\n");
  });

  it("stops after one run when the sources cannot be put back", async () => {
    const fake = await withRestore(async () => refused("the disk is gone"));
    expect(await strengthenLeaf(fake.context, job())).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason:
        "IA could not put the source files back: the disk is gone\nIA could not put the leaf's files back: the disk is gone",
    });
    expect(fake.builderRuns).toHaveLength(1);
  });

  it("says a problem once when the clean-up meets it again", async () => {
    const fake = await hardenSetup();
    fake.script.builders.push(
      edits({ "notes.md": "n\n", "a.spec.ts": "new\n" }),
    );
    expect(await strengthenLeaf(fake.context, job())).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason: "IA left unattributed files in place: notes.md",
      removed: ["a.spec.ts"],
    });
    expect(fake.files.get("notes.md")).toBe("n\n");
    expect(fake.builderRuns).toHaveLength(1);
  });

  it("runs the builder again after a run whose only change IA undid", async () => {
    const fake = await hardenSetup();
    fake.script.builders.push(edits({ "a.ts": "hacked\n" }, "done"));
    expect(await strengthenLeaf(fake.context, job())).toEqual({
      node_id: "1.1",
      attempts: 2,
      strengthened: false,
      reason: NO_TEST,
      restored: ["a.ts"],
    });
    expect(fake.briefs[1]).toBe(
      `${fake.briefs[0]}\n\n## Attempt 1 failed\n\n${NO_TEST}\ndone\nIA restored source files you changed: a.ts`,
    );
    expect(fake.builderRuns).toHaveLength(2);
  });

  it("sums the spend of every attempt", async () => {
    const fake = await hardenSetup();
    // The first cost is the stale file of an earlier run, then one cost per attempt.
    fake.script.costs.push(null, SPEND, SPEND);
    fake.script.builders.push(
      edits({ "a.test.ts": "wrong\n" }),
      edits({ "a.test.ts": "stronger\n" }),
    );
    fake.script.tests.push(ran(1, "1 failed"));
    expect(await strengthenLeaf(fake.context, job())).toEqual({
      node_id: "1.1",
      attempts: 2,
      strengthened: true,
      spend: { usd: 1, runs: 2, input_tokens: 20, output_tokens: 40 },
    });
  });

  it("returns the reason when a port throws before the builder runs", async () => {
    const fake = await hardenSetup({
      probe: {
        snapshotFiles: async () => {
          throw new Error("boom");
        },
      },
    });
    expect(await strengthenLeaf(fake.context, job())).toEqual({
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      reason: "IA stopped on an unexpected error: boom",
    });
    expect(fake.builderRuns).toEqual([]);
  });

  it("says so when the clean-up itself throws", async () => {
    const fake = await withRestore(async (only) => {
      if (only?.includes("a.test.ts")) throw new Error("boom");
      return ok([]);
    });
    expect(await strengthenLeaf(fake.context, job())).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason: `${NO_TEST}\nIA stopped on an unexpected error: boom`,
    });
  });
});
