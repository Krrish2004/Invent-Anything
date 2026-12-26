import { describe, expect, it, vi } from "vitest";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import {
  TEST_COMMAND,
  hardenSetup,
  ran,
  refused,
} from "./InventionHardenLeaf.fixture.js";
import { strengthenLeaf } from "./InventionHardenLeaf.js";
import { judgeStrengthening } from "./InventionHardenLeafAttempt.js";
import {
  edits,
  job,
  rewriteBuild,
  startedRun,
  withPorts,
  write,
} from "./InventionHardenLeafJob.fixture.js";

const DONE = ok(ran(0));
const WIDER = [...TEST_COMMAND, "a.spec.ts"];
const NOTHING = { restored: [], removed: [] };
const FAILING = "The strengthened tests fail:";

/** The fake workspace, the real submit behind a spy, and a run prepared with both. */
const setup = async (over: Parameters<typeof hardenSetup>[0] = {}) => {
  const fake = await hardenSetup(over);
  const submit = vi.fn(submitBuildInWorkspace);
  const run = await startedRun(fake.context, submit);
  return { ...fake, submit, run };
};

describe("judgeStrengthening", () => {
  it("words the builder's own failure as dispatch does, after putting the rule in force", async () => {
    const { run, submit, files, testRuns } = await setup();
    write(files, {
      "a.ts": "hacked\n",
      "a.test.ts": "new\n",
    });
    expect(await judgeStrengthening(run, ok(ran(3, "boom")))).toEqual({
      failed: "Builder exited with 3.\nboom",
      restored: ["a.ts"],
      removed: [],
    });
    // A changed test stays for the next attempt; only the clean-up puts it back.
    expect(files.get("a.test.ts")).toBe("new\n");
    const late = ok({ ...ran(0, "slow"), timed_out: true });
    expect(await judgeStrengthening(run, late)).toMatchObject({
      failed: "Builder timed out.\nslow",
    });
    expect(await judgeStrengthening(run, ok(ran(2)))).toMatchObject({
      failed: "Builder exited with 2.",
    });
    const unspawned = refused("spawn builder ENOENT");
    expect(await judgeStrengthening(run, unspawned)).toMatchObject({
      failed: "Builder could not run: spawn builder ENOENT",
    });
    expect(testRuns).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });

  it("says why the trial of the strengthened tests failed", async () => {
    const { run, submit, files, script, context } = await setup();
    write(files, { "a.test.ts": "stronger\n" });
    script.tests.push(
      ran(1, "FAIL a"),
      { ...ran(0, "still running"), timed_out: true },
      ran(1),
    );
    expect(await judgeStrengthening(run, DONE)).toEqual({
      failed: `${FAILING}\nFAIL a`,
      ...NOTHING,
    });
    expect(await judgeStrengthening(run, DONE)).toMatchObject({
      failed: `${FAILING}\nThe test run timed out.\nstill running`,
    });
    expect(await judgeStrengthening(run, DONE)).toMatchObject({
      failed: FAILING,
    });
    const broken = withPorts(context, {
      probe: { runTest: async () => refused("make: not found") },
    });
    const judged = await judgeStrengthening({ ...run, context: broken }, DONE);
    expect(judged.failed).toBe(`${FAILING}\nmake: not found`);
    expect(submit).not.toHaveBeenCalled();
  });

  it("halts when IA cannot put the rule in force", async () => {
    const { run, context } = await setup();
    const stuck = {
      restore: async () => refused("the disk is gone"),
      changed: async () => ok([]),
    };
    const first = await judgeStrengthening({ ...run, snapshot: stuck }, DONE);
    expect(first).toEqual({
      failed: "IA could not put the source files back: the disk is gone",
      halt: true,
      ...NOTHING,
    });
    const unread = {
      restore: async () => ok(["a.ts"]),
      changed: async () => refused("a.test.ts cannot be read"),
    };
    const second = await judgeStrengthening({ ...run, snapshot: unread }, DONE);
    expect(second).toEqual({
      failed: "IA could not compare the test files: a.test.ts cannot be read",
      halt: true,
      restored: ["a.ts"],
      removed: [],
    });
    const lost = withPorts(context, {
      store: { read: async () => refused("the ledger is gone") },
    });
    const third = await judgeStrengthening({ ...run, context: lost }, DONE);
    expect(third).toEqual({
      failed: "the ledger is gone",
      halt: true,
      ...NOTHING,
    });
  });

  it("submits from the build that passed when an earlier submit recorded a failed one", async () => {
    const { run, submit, files, ledgers, testRuns } = await setup();
    rewriteBuild(ledgers, { passed: false });
    write(files, { "a.spec.ts": "new tests\n" });
    expect(await judgeStrengthening(run, DONE)).toEqual({
      failed: null,
      ...NOTHING,
    });
    expect(submit.mock.calls[0]?.[1]).toMatchObject({
      test_files: ["a.test.ts", "a.spec.ts"],
      test_command: WIDER,
    });
    expect(testRuns).toEqual([WIDER.join(" "), WIDER.join(" ")]);
  });

  it("leaves a new file that a node owns, and removes nothing it cannot list", async () => {
    const { run, files } = await setup();
    // Leaf 1.2 plans b.ts.
    write(files, { "b.ts": "export const b = 2;\n", "a.test.ts": "more\n" });
    expect(await judgeStrengthening(run, DONE)).toEqual({
      failed: null,
      ...NOTHING,
    });
    expect(files.has("b.ts")).toBe(true);
    const unlisted = await setup({ probe: { listFiles: undefined } });
    write(unlisted.files, { "notes.md": "n\n", "a.test.ts": "more\n" });
    expect(await judgeStrengthening(unlisted.run, DONE)).toEqual({
      failed: null,
      ...NOTHING,
    });
    expect(unlisted.files.has("notes.md")).toBe(true);
  });

  it("does not try a leaf whose build records no test command", async () => {
    const { run, submit, files, ledgers } = await setup();
    // A pinned build is resubmitted without files and without a command.
    rewriteBuild(ledgers, { pin: { digest: "a".repeat(64), detail: "d" } });
    write(files, { "a.test.ts": "stronger\n" });
    expect((await judgeStrengthening(run, DONE)).failed).toBe(
      "Node 1.1 records no test command, so its strengthened tests cannot be tried.",
    );
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("strengthenLeaf with a builder that changes no test", () => {
  it("gives no trial and no submit, and the reason holds the builder's last output", async () => {
    const fake = await hardenSetup();
    const submit = vi.fn(submitBuildInWorkspace);
    const equivalent = "Equivalent: a.ts:3";
    fake.script.builders.push(edits({}, `${"x".repeat(500)}\n${equivalent}`));
    const leaf = await strengthenLeaf(fake.context, job(), undefined, {
      submit,
    });
    // The reason keeps the end of a long output, where the builder's last words are.
    expect(leaf).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason: `The builder changed no test file.\n…${"x".repeat(380)}\n${equivalent}`,
    });
    // The builder gave its answer in a clean run, so the second attempt is not paid for.
    expect(fake.builderRuns).toHaveLength(1);
    expect(fake.testRuns).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });
});
