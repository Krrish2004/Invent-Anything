import { describe, expect, it } from "vitest";
import { ok } from "../../domain/result.js";
import { UNLISTED } from "./InventionAttemptCleanup.js";
import { repairSetup, refused } from "./InventionRepairLeaf.fixture.js";
import {
  prepared,
  withPorts,
  write,
} from "./InventionRepairLeafJob.fixture.js";
import { enforce } from "./InventionRepairJudgeRules.js";
import type { RepairState } from "./InventionRepairLeaf.js";

/** The rules of a state, failing the test when a rule could not be put in force. */
const enforced = async (state: RepairState) => {
  const rules = await enforce(state);
  if ("failed" in rules) throw new Error(rules.failed ?? "no reason was given");
  return rules;
};

describe("enforce", () => {
  it("puts back the tests of the failing node and names the changed suspects", async () => {
    const fake = await repairSetup();
    const state = await prepared(fake.context, fake.ports);
    write(fake.files, { "glue.test.ts": "changed glue\n", "a.ts": "hacked\n" });
    const rules = await enforced(state);
    expect(rules.restored).toEqual(["glue.test.ts"]);
    expect(fake.files.get("glue.test.ts")).toBe("test glue\n");
    expect(rules.changed.map((suspect) => suspect.node_id)).toEqual(["1.1.1"]);
    expect([...rules.changedFiles]).toEqual(["a.ts"]);
    expect(rules.created).toEqual([]);
    expect(rules.removed).toEqual([]);
  });

  it("accepts the exact colocated test of a suspect", async () => {
    const fake = await repairSetup();
    const state = await prepared(fake.context, fake.ports);
    write(fake.files, { "b.test.ts": "more\n" });
    const rules = await enforced(state);
    expect(rules.created).toEqual(["b.test.ts"]);
    expect(rules.removed).toEqual([]);
    expect(fake.files.get("b.test.ts")).toBe("more\n");
    expect(rules.changed.map((suspect) => suspect.node_id)).toEqual(["1.1.2"]);
  });

  it("halts when the ledger cannot be read", async () => {
    const fake = await repairSetup();
    const state = await prepared(fake.context, fake.ports);
    const lost = withPorts(state.context, {
      store: { read: async () => refused("the ledger is gone") },
    });
    expect(await enforce({ ...state, context: lost })).toEqual({
      failed: "the ledger is gone",
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("halts when the tests of the failing node cannot be put back", async () => {
    const fake = await repairSetup();
    const state = await prepared(fake.context, fake.ports);
    const stuck = {
      ...state,
      snapshot: {
        restore: async () => refused("the disk is gone"),
        changed: async () => ok([]),
      },
    };
    expect(await enforce(stuck)).toEqual({
      failed: "IA could not put the files back: the disk is gone",
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("halts when the workspace cannot be listed", async () => {
    const fake = await repairSetup();
    const state = await prepared(fake.context, fake.ports);
    const unlisted = withPorts(state.context, {
      probe: { listFiles: async () => refused("git is missing") },
    });
    expect(await enforce({ ...state, context: unlisted })).toEqual({
      failed: UNLISTED,
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });

  it("protects the failing tests and reports unclaimed writes without deleting them", async () => {
    const fake = await repairSetup();
    const state = await prepared(fake.context, fake.ports);
    write(fake.files, {
      "glue.test.ts": "changed\n",
      "notes.md": "n\n",
      "b.test.ts": "new\n",
      "other.test.ts": "worker\n",
    });
    expect(await enforce(state)).toEqual({
      failed: "IA left unattributed files in place: notes.md, other.test.ts",
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: ["glue.test.ts"],
      removed: [],
    });
    expect(fake.files.get("glue.test.ts")).toBe("test glue\n");
    expect(fake.files.get("notes.md")).toBe("n\n");
    expect(fake.files.get("other.test.ts")).toBe("worker\n");
    expect(fake.files.get("b.test.ts")).toBe("new\n");
  });

  it("halts when the files cannot be compared", async () => {
    const fake = await repairSetup();
    const state = await prepared(fake.context, fake.ports);
    const unread = {
      ...state,
      snapshot: {
        restore: async () => ok([]),
        changed: async () => refused("a.ts cannot be read"),
      },
    };
    expect(await enforce(unread)).toEqual({
      failed: "IA could not compare the files: a.ts cannot be read",
      halt: true,
      changed: [],
      testsAdded: [],
      untested: [],
      restored: [],
      removed: [],
    });
  });
});
