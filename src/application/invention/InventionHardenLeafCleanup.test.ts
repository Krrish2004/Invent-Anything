import { describe, expect, it, vi } from "vitest";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import {
  INITIAL,
  TEST_COMMAND,
  WS,
  digest,
  hardenSetup,
  ran,
  refused,
} from "./InventionHardenLeaf.fixture.js";
import { strengthenLeaf } from "./InventionHardenLeaf.js";
import { createdSince } from "./InventionAttemptCleanup.js";
import { buildPasses, cleanUpLeaf } from "./InventionHardenLeafCleanup.js";
import {
  edits,
  job,
  rewriteBuild,
  startedRun,
  withPorts,
  write,
} from "./InventionHardenLeafJob.fixture.js";

const WIDER = [...TEST_COMMAND, "a.spec.ts"];
const ONCE = { ...job().builder, attempts: 1 };
const READ_ONLY = "read-only file system";

/** The fake workspace, the real submit behind a spy, and a run prepared with both. */
const setup = async () => {
  const fake = await hardenSetup();
  const submit = vi.fn(submitBuildInWorkspace);
  const run = await startedRun(fake.context, submit);
  const build = () => fake.ledgers.get(WS)?.nodes["1.1"]?.build;
  return { ...fake, submit, run, build };
};

const measured = (path: string, text: string) => ({
  path,
  sha256: digest(text),
  loc: 5,
});

describe("the file steps of a strengthening", () => {
  it("tells a passing build from a failed, a missing and an unknown one", async () => {
    const { ledgers } = await setup();
    const ledger = () => {
      const now = ledgers.get(WS);
      if (now === undefined) throw new Error("The workspace has no ledger.");
      return now;
    };
    expect(buildPasses(ledger(), "1.1")).toBe(true);
    expect(buildPasses(ledger(), "1.2")).toBe(false);
    expect(buildPasses(ledger(), "1.2.1")).toBe(false);
    rewriteBuild(ledgers, { passed: false });
    expect(buildPasses(ledger(), "1.1")).toBe(false);
  });

  it("lists the files made since the builder first ran, and gives null when it no longer can", async () => {
    const { run, files, context } = await setup();
    expect(await createdSince(run)).toEqual([]);
    write(files, { "notes.md": "n\n", "a.spec.ts": "new\n" });
    expect(await createdSince(run)).toEqual(["a.spec.ts", "notes.md"]);
    // Without a first listing there is nothing to compare with.
    expect(await createdSince({ ...run, before: undefined })).toEqual([]);
    const unlisted = withPorts(context, {
      probe: { listFiles: async () => refused("git is missing") },
    });
    expect(await createdSince({ ...run, context: unlisted })).toBeNull();
  });

  it("reports a claimed test that the probe cannot remove", async () => {
    const { run, files, context } = await setup();
    write(files, { "a.spec.ts": "n\n" });
    const without = withPorts(context, { probe: { removeFiles: undefined } });
    const kept = await cleanUpLeaf({ ...run, context: without });
    expect(kept.problems).toEqual([
      "IA could not remove the new files a.spec.ts: this IA cannot remove files",
    ]);
    expect(files.get("a.spec.ts")).toBe("n\n");
  });
});

describe("cleanUpLeaf", () => {
  it("rolls back only the leaf's files and reports an unclaimed write", async () => {
    const { run, submit, files } = await setup();
    // a.spec.ts is the leaf's by its name only; leaf 1.2 plans b.ts.
    write(files, {
      "a.ts": "hacked\n",
      "a.test.ts": "changed\n",
      "a.spec.ts": "new\n",
      "notes.md": "n\n",
      "b.ts": "export const b = 2;\n",
    });
    expect(await cleanUpLeaf(run)).toEqual({
      restored: ["a.test.ts", "a.ts"],
      removed: ["a.spec.ts"],
      problems: ["IA left unattributed files in place: notes.md"],
    });
    expect(Object.fromEntries(files)).toEqual({
      ...INITIAL,
      "notes.md": "n\n",
      "b.ts": "export const b = 2;\n",
    });
    // The recorded build still passes, so nothing is submitted.
    expect(submit).not.toHaveBeenCalled();
  });

  it("submits the build the leaf had when the ledger records a failed one", async () => {
    const { run, submit, files, ledgers, build } = await setup();
    // An attempt's submit recorded a failed build that lists the test file the attempt created.
    write(files, { "a.spec.ts": "new\n" });
    rewriteBuild(ledgers, {
      passed: false,
      test_files: [
        measured("a.test.ts", "test a\n"),
        measured("a.spec.ts", "new\n"),
      ],
      test_command: WIDER,
    });
    expect(await cleanUpLeaf(run)).toEqual({
      restored: [],
      removed: ["a.spec.ts"],
      problems: [],
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]?.[1]).toMatchObject({
      node_id: "1.1",
      files: ["a.ts"],
      test_files: ["a.test.ts"],
      test_command: TEST_COMMAND,
    });
    expect(build()?.passed).toBe(true);
    expect(build()?.test_files.map((file) => file.path)).toEqual(["a.test.ts"]);
  });

  it("says what it could not do", async () => {
    const { run, files, ledgers, script, context } = await setup();
    write(files, { "a.spec.ts": "n\n" });
    rewriteBuild(ledgers, { passed: false });
    script.tests.push(ran(1, "still red"));
    const snapshot = {
      restore: async () => refused("the disk is gone"),
      changed: async () => ok([]),
    };
    const stuck = withPorts(context, {
      probe: { removeFiles: async () => refused(READ_ONLY) },
    });
    const first = await cleanUpLeaf({ ...run, context: stuck, snapshot });
    expect(first).toEqual({
      restored: [],
      removed: [],
      problems: [
        "IA could not put the leaf's files back: the disk is gone",
        `IA could not remove the new files a.spec.ts: ${READ_ONLY}`,
        "The ledger still records a failed build of node 1.1. Build failed its tests:\nstill red",
      ],
    });
    const lost = withPorts(context, {
      store: { read: async () => refused("the ledger is gone") },
    });
    const second = await cleanUpLeaf({ ...run, context: lost });
    expect(second).toEqual({
      restored: [],
      removed: [],
      problems: [
        "IA could not read the ledger for clean-up: the ledger is gone",
        "IA left unattributed files in place: a.spec.ts",
      ],
    });
    expect(files.get("a.spec.ts")).toBe("n\n");
  });
});

describe("strengthenLeaf on a leaf it cannot strengthen", () => {
  it("never submits after a failing trial, and puts everything back after the last attempt", async () => {
    const fake = await hardenSetup();
    const submit = vi.fn(submitBuildInWorkspace);
    const before = fake.ledgers.get(WS);
    fake.script.builders.push(
      edits({ "a.test.ts": "one\n", "a.spec.ts": "new\n" }),
      edits({ "a.test.ts": "two\n" }),
    );
    fake.script.tests.push(ran(1, "FAIL one"), ran(1, "FAIL two"));
    const leaf = await strengthenLeaf(fake.context, job(), undefined, {
      submit,
    });
    expect(leaf).toEqual({
      node_id: "1.1",
      attempts: 2,
      strengthened: false,
      reason: "The strengthened tests fail:\nFAIL two",
      restored: ["a.test.ts"],
      removed: ["a.spec.ts"],
    });
    expect(submit).not.toHaveBeenCalled();
    expect(fake.testRuns).toEqual([WIDER.join(" "), WIDER.join(" ")]);
    expect(fake.briefs[1]).toBe(
      `${fake.briefs[0]}\n\n## Attempt 1 failed\n\nThe strengthened tests fail:\nFAIL one`,
    );
    expect(Object.fromEntries(fake.files)).toEqual(INITIAL);
    expect(fake.ledgers.get(WS)).toBe(before);
  });

  it("resubmits the leaf once in the clean-up when a submit failed after a passing trial", async () => {
    const { context, script, submit, files, build } = await setup();
    script.builders.push(edits({ "a.test.ts": "flaky\n" }));
    // The trial passes, the submit's own run fails, the run of the clean-up passes.
    script.tests.push(ran(0), ran(1, "flaky failed"), ran(0));
    const once = job({ builder: ONCE });
    const leaf = await strengthenLeaf(context, once, undefined, { submit });
    expect(leaf).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason: "Build failed its tests:\nflaky failed",
      restored: ["a.test.ts"],
    });
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]?.[1]).toMatchObject({
      node_id: "1.1",
      files: ["a.ts"],
      test_files: ["a.test.ts"],
      test_command: TEST_COMMAND,
    });
    expect(Object.fromEntries(files)).toEqual(INITIAL);
    expect(build()?.passed).toBe(true);
    expect(build()?.test_files[0]?.sha256).toBe(digest("test a\n"));
  });
});
