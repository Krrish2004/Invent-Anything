import { describe, expect, it, vi } from "vitest";
import { hardenBrief } from "../../domain/invention/inventionHardenBrief.js";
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
import { BRIEF, edits, job } from "./InventionHardenLeafJob.fixture.js";

const SPEND = { usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 20 };
const TRIAL = TEST_COMMAND.join(" ");
const WIDER = `${TRIAL} a.spec.ts`;
const PRESET = {
  preset: "claude" as const,
  concurrency: 1,
  timeout_ms: 1000,
  attempts: 2,
};

/** The fake workspace, the real submit behind a spy, and `strengthenLeaf` on leaf 1.1 with both. */
const setup = async () => {
  const fake = await hardenSetup();
  const submit = vi.fn(submitBuildInWorkspace);
  const strengthen = (
    change: Parameters<typeof job>[0] = {},
    signal?: AbortSignal,
  ) => strengthenLeaf(fake.context, job(change), signal, { submit });
  const build = () => fake.ledgers.get(WS)?.nodes["1.1"]?.build;
  return { ...fake, submit, strengthen, build };
};

describe("strengthenLeaf", () => {
  it("submits once after a passing trial and returns the spend", async () => {
    const { script, strengthen, submit, testRuns, builderRuns, build } =
      await setup();
    // The first cost is the stale file of an earlier run: it is dropped, not counted.
    script.costs.push({ ...SPEND, usd: 9 }, SPEND);
    script.builders.push(edits({ "a.test.ts": "stronger\n" }));
    expect(await strengthen()).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: true,
      spend: SPEND,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(builderRuns).toEqual([["builder", "/briefs/1.1.md"]]);
    // The trial, then the run of the submit itself.
    expect(testRuns).toEqual([TRIAL, TRIAL]);
    expect(build()?.passed).toBe(true);
    expect(build()?.test_files).toEqual([
      { path: "a.test.ts", sha256: digest("stronger\n"), loc: 5 },
    ]);
  });

  it("writes hardenBrief of the strengthen brief", async () => {
    const { script, strengthen, briefs } = await setup();
    script.builders.push(edits({ "a.test.ts": "stronger\n" }));
    await strengthen();
    expect(briefs).toEqual([
      hardenBrief(BRIEF, {
        files: ["a.ts"],
        testFiles: ["a.test.ts"],
        testCommand: TEST_COMMAND,
      }),
    ]);
  });

  it("restores a changed source and names it in the next attempt's note", async () => {
    const { script, strengthen, submit, briefs, files } = await setup();
    script.builders.push(
      edits({ "a.ts": "hacked\n", "a.test.ts": "wrong\n" }),
      edits({ "a.test.ts": "stronger\n" }),
    );
    script.tests.push(ran(1, "1 failed"));
    expect(await strengthen()).toEqual({
      node_id: "1.1",
      attempts: 2,
      strengthened: true,
      restored: ["a.ts"],
    });
    expect(files.get("a.ts")).toBe(INITIAL["a.ts"]);
    expect(files.get("a.test.ts")).toBe("stronger\n");
    expect(briefs[1]).toBe(
      `${briefs[0]}\n\n## Attempt 1 failed\n\nThe strengthened tests fail:\n1 failed\nIA restored source files you changed: a.ts`,
    );
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("keeps and submits a created colocated test", async () => {
    const { script, strengthen, submit, files, testRuns, build } =
      await setup();
    script.builders.push(edits({ "a.spec.ts": "more tests\n" }));
    expect(await strengthen()).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: true,
    });
    expect([...files.keys()].sort()).toEqual([
      "a.spec.ts",
      "a.test.ts",
      "a.ts",
    ]);
    expect(submit.mock.calls[0]?.[1]).toMatchObject({
      node_id: "1.1",
      files: ["a.ts"],
      test_files: ["a.test.ts", "a.spec.ts"],
      test_command: [...TEST_COMMAND, "a.spec.ts"],
    });
    expect(testRuns).toEqual([WIDER, WIDER]);
    expect(build()?.test_files.map((file) => file.path)).toEqual([
      "a.test.ts",
      "a.spec.ts",
    ]);
  });
});

describe("strengthenLeaf when a builder run ends badly", () => {
  it("counts a preset run that failed after claude answered as an attempt", async () => {
    const { script, strengthen } = await setup();
    script.costs.push(null, SPEND);
    script.builders.push(() => ok(ran(1, "ran out of turns")));
    const leaf = await strengthen({ builder: { ...PRESET, attempts: 1 } });
    expect(leaf).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason: "Builder exited with 1.\nran out of turns",
      spend: SPEND,
    });
  });

  it("returns not_started without a trial when the builder cannot start", async () => {
    const { script, strengthen, submit, testRuns } = await setup();
    script.builders.push(
      () => refused("spawn builder ENOENT"),
      () => ok(ran(1, "claude: not logged in")),
    );
    expect(await strengthen()).toEqual({
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      not_started: true,
      reason: "The builder could not start: spawn builder ENOENT",
    });
    // A preset run that exits non-zero and wrote no cost never reached claude.
    expect(await strengthen({ builder: PRESET })).toEqual({
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      not_started: true,
      reason: "The builder could not start: claude: not logged in",
    });
    expect(testRuns).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });

  it("ends as cancelled, not as not started, and puts the leaf back", async () => {
    const { script, strengthen, files, testRuns } = await setup();
    const controller = new AbortController();
    script.builders.push((written) => {
      written.set("a.test.ts", "half written\n");
      controller.abort();
      return refused("The builder was cancelled.");
    });
    expect(await strengthen({}, controller.signal)).toEqual({
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      reason: "The run was cancelled.",
      restored: ["a.test.ts"],
    });
    expect(testRuns).toEqual([]);
    expect(Object.fromEntries(files)).toEqual(INITIAL);
  });

  it("touches nothing when the run is cancelled before it starts", async () => {
    const { strengthen, snapshots, briefs } = await setup();
    const controller = new AbortController();
    controller.abort();
    expect(await strengthen({}, controller.signal)).toEqual({
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      reason: "The run was cancelled.",
    });
    expect([snapshots, briefs]).toEqual([[], []]);
  });

  it("stops when the brief cannot be written", async () => {
    const fake = await hardenSetup({
      store: { writeBrief: async () => refused("The disk is full.") },
    });
    const leaf = await strengthenLeaf(fake.context, job());
    expect(leaf).toEqual({
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      reason: "The disk is full.",
    });
    expect(fake.builderRuns).toEqual([]);
  });

  it("puts the leaf back and returns the reason when a port throws", async () => {
    const fake = await hardenSetup();
    fake.script.builders.push(edits({ "a.test.ts": "stronger\n" }));
    const submit = vi.fn(async () => {
      throw new Error("boom");
    });
    const leaf = await strengthenLeaf(fake.context, job(), undefined, {
      submit,
    });
    expect(leaf).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason: "IA stopped on an unexpected error: boom",
      restored: ["a.test.ts"],
    });
    expect(Object.fromEntries(fake.files)).toEqual(INITIAL);
  });

  it("keeps both builder costs and restores the leaf when a retry throws", async () => {
    const { script, strengthen, files, builderRuns, testRuns, submit } =
      await setup();
    script.costs.push(null, SPEND, SPEND);
    script.builders.push(
      edits({ "a.test.ts": "failed trial\n" }),
      (written) => {
        written.set("a.test.ts", "interrupted retry\n");
        throw new Error("retry crashed");
      },
    );
    script.tests.push(ran(1, "test failed"));

    expect(await strengthen()).toEqual({
      node_id: "1.1",
      attempts: 1,
      strengthened: false,
      reason: "IA stopped on an unexpected error: retry crashed",
      spend: { usd: 1, runs: 2, input_tokens: 20, output_tokens: 40 },
      restored: ["a.test.ts"],
    });
    expect(builderRuns).toHaveLength(2);
    expect(testRuns).toEqual([TRIAL]);
    expect(submit).not.toHaveBeenCalled();
    expect(Object.fromEntries(files)).toEqual(INITIAL);
  });
});
