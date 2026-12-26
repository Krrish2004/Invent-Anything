import { describe, expect, it } from "vitest";
import type { RepairTarget } from "../../domain/invention/inventionRepairRequests.js";
import { ok } from "../../domain/result.js";
import { repairSetup, refused, ran } from "./InventionRepairLeaf.fixture.js";
import { judgeRepair } from "./InventionRepairJudge.js";
import {
  prepared,
  withPorts,
  write,
} from "./InventionRepairLeafJob.fixture.js";

/** One builder run that exited with 0 and printed nothing. */
const DONE = ok(ran(0));
const RED = "red on the old code";

/** The prepared state of the fixture's target and the fake workspace. */
const setup = async (over: Partial<RepairTarget> = {}) => {
  const fake = await repairSetup();
  const state = await prepared(fake.context, fake.ports, over);
  return { fake, state };
};

describe("judgeRepair when a suspect changed", () => {
  it("never accepts a runner error, timeout or missing exit code as red", async () => {
    for (const [result, reason] of [
      [refused("spawn ENOENT"), "spawn ENOENT"],
      [
        ok({ ...ran(1, "partial"), timed_out: true }),
        "The test run timed out.\npartial",
      ],
      [ok({ ...ran(1), exit_code: null }), "The test run had no exit code."],
    ] as const) {
      const { fake, state } = await setup();
      write(fake.files, { "b.ts": "fixed\n", "b.test.ts": "new\n" });
      const context = withPorts(state.context, {
        probe: { runTest: async () => result },
      });
      expect(await judgeRepair({ ...state, context }, DONE)).toMatchObject({
        failed: `Node 1.1.2: ${reason}`,
        halt: true,
        changed: [],
      });
      expect(fake.files.get("b.ts")).toBe("fixed\n");
      expect(fake.reverify).not.toHaveBeenCalled();
    }
  });

  it("restores the builder's files and stops on cancellation during the red check", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "b.ts": "fixed\n", "b.test.ts": "new\n" });
    const controller = new AbortController();
    const context = withPorts(state.context, {
      probe: {
        runTest: async () => {
          controller.abort();
          return ok(ran(1, "partial"));
        },
      },
    });
    const run = { ...state.run, signal: controller.signal };
    expect(await judgeRepair({ ...state, context, run }, DONE)).toMatchObject({
      failed: "Node 1.1.2: The test run was cancelled.",
      halt: true,
    });
    expect(fake.files.get("b.ts")).toBe("fixed\n");
    expect(fake.reverify).not.toHaveBeenCalled();
  });

  it("refuses a changed suspect that has no new test", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "a.ts": "fixed\n" });
    expect(await judgeRepair(state, DONE)).toEqual({
      failed:
        "Node 1.1.1 changed, but no test of it is new: add a test that fails without your change.",
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("names a changed suspect without a new test as untested", async () => {
    const { fake, state } = await setup({ require_red: false });
    write(fake.files, { "a.ts": "fixed\n" });
    fake.reverify.mockResolvedValueOnce(
      ok({ ...fake.base, rebuilt: [{ node_id: "1.1", passed: true }] }),
    );
    expect(await judgeRepair(state, DONE)).toEqual({
      failed: null,
      changed: ["1.1.1"],
      testsAdded: [],
      untested: ["1.1.1"],
      restored: [],
      removed: [],
    });
  });

  it("refuses new tests that pass on the old code", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "b.ts": "fixed\n", "b.test.ts": "weak\n" });
    fake.script.tests.push(ran(0));
    expect(await judgeRepair(state, DONE)).toEqual({
      failed:
        "Node 1.1.2: its new tests pass on the old code, so they do not show the fault.",
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
    // The builder's source is on disk again after the check.
    expect(fake.files.get("b.ts")).toBe("fixed\n");
  });

  it("names a suspect whose new tests pass on the old code as untested", async () => {
    const { fake, state } = await setup({ require_red: false });
    write(fake.files, { "b.ts": "fixed\n", "b.test.ts": "weak\n" });
    fake.script.tests.push(ran(0));
    fake.reverify.mockResolvedValueOnce(
      ok({ ...fake.base, rebuilt: [{ node_id: "1.1", passed: true }] }),
    );
    expect(await judgeRepair(state, DONE)).toEqual({
      failed: null,
      changed: ["1.1.2"],
      testsAdded: ["b.test.ts"],
      untested: ["1.1.2"],
      restored: [],
      removed: [],
    });
  });

  it("puts the builder's test files back when its old tests fail", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "a.ts": "fixed\n", "a.test.ts": "weaker\n" });
    fake.script.tests.push(ran(1, "old tests broke"));
    expect(await judgeRepair(state, DONE)).toEqual({
      failed: "Node 1.1.1: its old tests fail on your change:\nold tests broke",
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
    // The suspect's recorded command runs the old tests, and the files are the builder's again.
    expect(fake.testRuns).toEqual(["vitest run a.test.ts"]);
    expect(fake.files.get("a.test.ts")).toBe("weaker\n");
    expect(fake.files.get("a.ts")).toBe("fixed\n");
  });
});

describe("judgeRepair when the run or a rule stops it", () => {
  it("keeps the builder's own failure as the attempt's failure", async () => {
    const { state } = await setup();
    expect(await judgeRepair(state, ok(ran(1, "ran out of turns")))).toEqual({
      failed: "Builder exited with 1.\nran out of turns",
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("names the builder's last words when it changed no listed file", async () => {
    const { state } = await setup();
    expect(await judgeRepair(state, ok(ran(0, "Equivalent: a.ts:3")))).toEqual({
      failed: "The builder changed no listed file.\nEquivalent: a.ts:3",
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("halts when a file of the suspect cannot be put back", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "a.ts": "fixed\n", "a.test.ts": "weaker\n" });
    const stuck = {
      ...state,
      snapshot: {
        restore: async (only?: readonly string[]) =>
          only?.includes("a.test.ts") ? refused("the disk is gone") : ok([]),
        changed: async () => ok(["a.ts", "a.test.ts"]),
      },
    };
    expect(await judgeRepair(stuck, DONE)).toEqual({
      failed: "IA could not put the files back: the disk is gone",
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("halts when the probe cannot snapshot files", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "a.ts": "fixed\n" });
    const blind = withPorts(state.context, {
      probe: { snapshotFiles: undefined },
    });
    expect(await judgeRepair({ ...state, context: blind }, DONE)).toEqual({
      failed: "This IA cannot snapshot files, so it cannot check a change.",
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("says the failing command still fails when reverify rebuilt nothing", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "b.ts": "fixed\n", "b.test.ts": "t\n" });
    fake.script.tests.push(ran(1, RED));
    const judged = await judgeRepair(state, DONE);
    expect(judged.failed).toBe(
      "The failing command still fails: IA did not rebuild it.",
    );
  });

  it("names the first rebuilt node that failed", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "b.ts": "fixed\n", "b.test.ts": "t\n" });
    fake.script.tests.push(ran(1, RED));
    fake.reverify.mockResolvedValueOnce(
      ok({
        ...fake.base,
        rebuilt: [
          { node_id: "1.1.2", passed: false },
          { node_id: "1.1", passed: false },
        ],
        limitations: ["Node 1.1.2's rebuild ran and its tests failed."],
      }),
    );
    const judged = await judgeRepair(state, DONE);
    expect(judged.failed).toBe(
      "Node 1.1.2 failed its own tests after the change: Node 1.1.2's rebuild ran and its tests failed.",
    );
  });
});
