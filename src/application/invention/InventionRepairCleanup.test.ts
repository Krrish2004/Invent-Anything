import { describe, expect, it } from "vitest";
import { ok } from "../../domain/result.js";
import {
  INITIAL,
  ran,
  repairSetup,
  refused,
} from "./InventionRepairLeaf.fixture.js";
import { UNLISTED } from "./InventionAttemptCleanup.js";
import { cleanUpRepair } from "./InventionRepairCleanup.js";
import { judgeRepair } from "./InventionRepairJudge.js";
import { repairNode } from "./InventionRepairLeaf.js";
import {
  edits,
  prepared,
  runOptions,
  target,
  withPorts,
  write,
} from "./InventionRepairLeafJob.fixture.js";

/** The node ids of the reverify request: the closure of 1.1, then 1.1 itself. */
const CLOSURE = ["1.1.1", "1.1.2", "1.1"];

/** The prepared state of the fixture's target and the fake workspace. */
const setup = async () => {
  const fake = await repairSetup();
  const state = await prepared(fake.context, fake.ports);
  return { fake, state };
};

describe("cleanUpRepair", () => {
  it("stops before a retry can claim edits made during the rebuild", async () => {
    const fake = await repairSetup();
    fake.script.builders.push(edits({ "b.ts": "fix", "b.test.ts": "test" }));
    fake.script.tests.push(ran(1));
    fake.reverify.mockImplementationOnce(async () => {
      fake.files.set("b.test.ts", "worker");
      return ok({ ...fake.base, rebuilt: [] });
    });
    const outcome = await repairNode(
      fake.context,
      target(),
      runOptions(),
      fake.ports,
    );
    expect(fake.builderRuns).toHaveLength(1);
    expect(outcome.reason).toContain("IA left later edits in place: b.test.ts");
    expect(fake.files.get("b.test.ts")).toBe("worker");
    expect(fake.files.get("b.ts")).toBe(INITIAL["b.ts"]);
  });

  it("preserves an edit to the temporarily restored source through both restores", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "b.ts": "builder", "b.test.ts": "builder test" });
    const context = withPorts(state.context, {
      probe: {
        runTest: async () => {
          expect(fake.files.get("b.ts")).toBe(INITIAL["b.ts"]);
          fake.files.set("b.ts", "other worker");
          return ok(ran(1));
        },
      },
    });
    const run = { ...state, context };
    expect(await judgeRepair(run, ok(ran(0)))).toMatchObject({
      halt: true,
      failed: "Node 1.1.2: Files changed during the test: b.ts",
    });
    expect(fake.files.get("b.ts")).toBe("other worker");
    expect(await cleanUpRepair(run)).toEqual({
      restored: [],
      removed: ["b.test.ts"],
      problems: ["IA left later edits in place: b.ts"],
    });
    expect(fake.files.get("b.ts")).toBe("other worker");
  });

  it("leaves writes made during the rebuild, including a replacement for a new test", async () => {
    const { fake, state } = await setup();
    write(fake.files, { "b.ts": "builder", "b.test.ts": "builder test" });
    fake.script.tests.push(ran(1));
    fake.reverify.mockImplementationOnce(async () => {
      write(fake.files, {
        "a.ts": "another source",
        "b.test.ts": "another test",
      });
      return ok({ ...fake.base, rebuilt: [] });
    });
    const judged = await judgeRepair(state, ok(ran(0)));
    expect(judged.failed).toContain("still fails");
    expect(await cleanUpRepair(state)).toEqual({
      restored: ["b.ts"],
      removed: [],
      problems: ["IA left later edits in place: a.ts, b.test.ts"],
    });
    expect(fake.files.get("a.ts")).toBe("another source");
    expect(fake.files.get("b.test.ts")).toBe("another test");
    expect(fake.files.get("b.ts")).toBe(INITIAL["b.ts"]);
  });

  it("honors a new ledger owner of a suspect's colocated test", async () => {
    const { fake, state } = await setup();
    const { nodes } = state.original;
    const node = nodes["1.1"];
    if (!node?.build) throw new Error("Missing integration build");
    const build = {
      ...node.build,
      test_files: [{ path: "b.test.ts", loc: 1, sha256: "b".repeat(64) }],
    };
    fake.ledgers.set(state.target.workspace, {
      ...state.original,
      nodes: { ...nodes, "1.1": { ...node, build } },
    });
    fake.files.set("b.test.ts", "other worker");
    expect(await cleanUpRepair(state)).toEqual({
      restored: [],
      removed: [],
      problems: ["IA left unattributed files in place: b.test.ts"],
    });
    expect(fake.files.get("b.test.ts")).toBe("other worker");
    expect(fake.reverify).not.toHaveBeenCalled();
  });
});

describe("repair rollback and rebuild", () => {
  it("rolls back a suspect's new test but leaves unrelated project changes", async () => {
    const fake = await repairSetup();
    fake.files.set("README.md", "original");
    const state = await prepared(fake.context, fake.ports);
    const snapshot = await fake.context.probe.snapshotFiles?.(
      state.target.workspace,
      [...Object.keys(INITIAL), "README.md"],
      "repair_invention",
    );
    if (!snapshot?.ok) throw new Error("Missing snapshot");
    write(fake.files, {
      "a.ts": "hacked\n",
      "notes.md": "n\n",
      "b.test.ts": "t\n",
      "README.md": "another edit",
    });
    expect(await cleanUpRepair({ ...state, snapshot: snapshot.value })).toEqual(
      {
        restored: ["a.ts"],
        removed: ["b.test.ts"],
        problems: ["IA left unattributed files in place: notes.md"],
      },
    );
    expect(Object.fromEntries(fake.files)).toEqual({
      ...INITIAL,
      "notes.md": "n\n",
      "README.md": "another edit",
    });
    // The closure is rebuilt from the restored files, so the node fails again.
    expect(fake.reverify).toHaveBeenCalledTimes(1);
    expect(fake.reverify.mock.calls[0]?.[1]?.node_ids).toEqual(CLOSURE);
  });

  it("rebuilds nothing when the clean-up undid nothing", async () => {
    const { fake, state } = await setup();
    expect(await cleanUpRepair(state)).toEqual({
      restored: [],
      removed: [],
      problems: [],
    });
    expect(fake.reverify).not.toHaveBeenCalled();
  });

  it("says the problem when a new file cannot be removed", async () => {
    const stuck = await repairSetup({
      probe: { removeFiles: async () => refused("read-only file system") },
    });
    const state = await prepared(stuck.context, stuck.ports);
    write(stuck.files, { "a.ts": "hacked\n", "b.test.ts": "n\n" });
    expect(await cleanUpRepair(state)).toEqual({
      restored: ["a.ts"],
      removed: [],
      problems: [
        "IA could not remove the new files b.test.ts: read-only file system",
      ],
    });
    // The file stays, and the closure is still rebuilt from the restored files.
    expect(stuck.files.get("b.test.ts")).toBe("n\n");
    expect(stuck.reverify).toHaveBeenCalledTimes(1);
  });

  it("says the problem when the workspace cannot be listed", async () => {
    const { fake, state } = await setup();
    const unlisted = withPorts(state.context, {
      probe: { listFiles: async () => refused("git is missing") },
    });
    write(fake.files, { "a.ts": "hacked\n" });
    const cleaned = await cleanUpRepair({ ...state, context: unlisted });
    expect(cleaned.problems).toEqual([UNLISTED]);
    expect(cleaned.restored).toEqual(["a.ts"]);
  });

  it("says the problem when the files cannot be put back", async () => {
    const { fake, state } = await setup();
    const stuck = {
      ...state,
      snapshot: {
        restore: async () => refused("the disk is gone"),
        changed: async () => ok([]),
      },
    };
    write(fake.files, { "a.ts": "hacked\n" });
    expect(await cleanUpRepair(stuck)).toEqual({
      restored: [],
      removed: [],
      problems: ["IA could not put the files back: the disk is gone"],
    });
  });

  it("says the problem when the rebuild after the clean-up is refused", async () => {
    const { fake, state } = await setup();
    fake.reverify.mockResolvedValueOnce(refused("the ledger is gone"));
    write(fake.files, { "a.ts": "hacked\n" });
    expect(await cleanUpRepair(state)).toEqual({
      restored: ["a.ts"],
      removed: [],
      problems: ["IA could not rebuild after the clean-up: the ledger is gone"],
    });
  });
});
