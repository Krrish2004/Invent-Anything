import { describe, expect, it } from "vitest";
import { repairBrief } from "../../domain/invention/inventionRepairBrief.js";
import type { RepairTarget } from "../../domain/invention/inventionRepairRequests.js";
import { repairSetup, refused, WS } from "./InventionRepairLeaf.fixture.js";
import {
  prepared,
  runOptions,
  target,
} from "./InventionRepairLeafJob.fixture.js";
import { prepareRepair } from "./InventionRepairLeafStart.js";

type Fake = Awaited<ReturnType<typeof repairSetup>>;

const STALE = { usd: 9, runs: 1, input_tokens: 1, output_tokens: 1 };
const NO_SNAPSHOT =
  "This IA cannot snapshot files, so it cannot put a leaf back after a builder changed it.";

const prepare = (fake: Fake, over: Partial<RepairTarget> = {}) =>
  prepareRepair(fake.context, target(over), runOptions(), fake.ports);

/** The failing node 1.1 as the ledger holds it. */
const nodeOf = (fake: Fake) => {
  const found = fake.ledgers.get(WS)?.nodes["1.1"];
  if (found === undefined) throw new Error("Node 1.1 is missing.");
  return found;
};

describe("prepareRepair", () => {
  it("gives the state of a target with suspects", async () => {
    const fake = await repairSetup();
    // The first cost is the stale file of an earlier run: it is dropped, not counted.
    fake.script.costs.push(STALE);
    const ready = await prepare(fake);
    if (typeof ready === "string") throw new Error(ready);
    const { state, text } = ready;
    expect(state.target).toEqual(target());
    expect(state.original).toBe(fake.ledgers.get(WS));
    // Snapshot A holds the suspects' files and tests and the failing node's tests, each once.
    expect(fake.snapshots).toEqual([
      ["a.ts", "a.test.ts", "b.ts", "glue.test.ts"],
    ]);
    expect(state.before).toEqual(["a.test.ts", "a.ts", "b.ts", "glue.test.ts"]);
    expect(text).toBe(repairBrief(target(), nodeOf(fake)));
    expect(fake.script.costs).toEqual([]);
    expect([fake.builderRuns, fake.briefs]).toEqual([[], []]);
  });

  it("refuses a target with no suspect leaf", async () => {
    const fake = await repairSetup();
    expect(await prepare(fake, { suspects: [] })).toBe(
      "Node 1.1 has no suspect leaf, so a builder has nothing to change; name the leaves it may change.",
    );
    expect(fake.snapshots).toEqual([]);
  });

  it("refuses a node that is missing or in another workspace", async () => {
    const fake = await repairSetup();
    expect(await prepare(fake, { node_id: "1.2.1" })).toBe(
      "Node 1.2.1 does not exist.",
    );
    expect(await prepare(fake, { workspace: "/no/invention" })).toBe(
      "This workspace has no invention yet. Call start_invention first.",
    );
    expect(fake.snapshots).toEqual([]);
  });

  it("refuses when IA cannot snapshot files or write a brief", async () => {
    const blind = await repairSetup({ probe: { snapshotFiles: undefined } });
    expect(await prepare(blind)).toBe(NO_SNAPSHOT);
    const mute = await repairSetup({ store: { writeBrief: undefined } });
    expect(await prepare(mute)).toBe("This IA cannot write a builder brief.");
    expect(mute.snapshots).toEqual([]);
    const big = 'File "a.ts" is larger than 4 MiB.';
    const heavy = await repairSetup({
      probe: { snapshotFiles: async () => refused(big) },
    });
    expect(await prepare(heavy)).toBe(big);
  });

  it("leaves the file list undefined when the workspace cannot be listed", async () => {
    const without = await repairSetup({ probe: { listFiles: undefined } });
    expect(
      (await prepared(without.context, without.ports)).before,
    ).toBeUndefined();
    const failing = await repairSetup({
      probe: { listFiles: async () => refused("git is missing") },
    });
    expect(
      (await prepared(failing.context, failing.ports)).before,
    ).toBeUndefined();
  });
});
