import { describe, expect, it, vi } from "vitest";
import { repairBrief } from "../../domain/invention/inventionRepairBrief.js";
import { NO_SPEND } from "../../domain/invention/inventionSpend.js";
import { ok } from "../../domain/result.js";
import {
  INITIAL,
  WS,
  repairSetup,
  refused,
  ran,
} from "./InventionRepairLeaf.fixture.js";
import { repairNode } from "./InventionRepairLeaf.js";
import {
  edits,
  runOptions,
  target,
  withPorts,
} from "./InventionRepairLeafJob.fixture.js";

const SPEND = { usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 20 };
/** The cost file of an earlier run, which step 1 drops before the first attempt. */
const STALE = { usd: 9, runs: 1, input_tokens: 1, output_tokens: 1 };
/** The node ids of the reverify request: the closure of 1.1, then 1.1 itself. */
const CLOSURE = ["1.1.1", "1.1.2", "1.1"];
const RED = "Node 1.1's rebuild ran and its tests failed.";

type Fake = Awaited<ReturnType<typeof repairSetup>>;

/** The failing node 1.1 as the ledger holds it. */
const nodeOf = (fake: Fake) => {
  const found = fake.ledgers.get(WS)?.nodes["1.1"];
  if (found === undefined) throw new Error("Node 1.1 is missing.");
  return found;
};

/** A reverify answer of the closure: 1.1 rebuilt, passed or not, with a reason line. */
const rebuiltAs = (fake: Fake, passed: boolean, reason?: string) =>
  ok({
    ...fake.base,
    rebuilt: [{ node_id: "1.1", passed }],
    ...(reason === undefined ? {} : { limitations: [reason] }),
  });

/** The fake workspace and `repairNode` on the fixture's target. */
const setup = async () => {
  const fake = await repairSetup();
  const repair = (run = runOptions()) =>
    repairNode(fake.context, target(), run, fake.ports);
  return { fake, repair };
};

describe("repairNode spending and provider stops", () => {
  it("checks max_usd before retrying the same node and retains the first spend", async () => {
    const { fake, repair } = await setup();
    fake.script.costs.push(null, SPEND);
    fake.script.builders.push(() => ok(ran(1, "builder failed")));
    const outcome = await repair(
      runOptions({ budget: { maxUsd: 0.5, spent: NO_SPEND } }),
    );
    expect(outcome).toMatchObject({
      attempts: 1,
      repaired: false,
      spend: SPEND,
    });
    expect(outcome.reason).toContain("max_usd");
    expect(fake.builderRuns).toHaveLength(1);
  });

  it("reports a paid provider failure as a stall with no counted attempt", async () => {
    const { fake } = await setup();
    fake.script.costs.push(null, SPEND);
    fake.script.builders.push(() => ok(ran(1, "provider unavailable")));
    const fault = { class: "provider_error" } as const;
    const takeRunFault = vi
      .fn()
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce(ok(fault));
    const context = withPorts(fake.context, { store: { takeRunFault } });
    expect(
      await repairNode(context, target(), runOptions(), fake.ports),
    ).toMatchObject({
      attempts: 0,
      repaired: false,
      spend: SPEND,
      stalled: fault,
    });
    expect(fake.builderRuns).toHaveLength(1);
    expect(fake.reverify).not.toHaveBeenCalled();
  });
});

describe("repairNode attempts", () => {
  it("repairs the node and returns the changed leaves, the new tests and the spend", async () => {
    const { fake, repair } = await setup();
    fake.script.costs.push(STALE, SPEND);
    // The builder fixes the source of leaf 1.1.2 and writes its first test.
    fake.script.builders.push(
      edits({ "b.ts": "fixed\n", "b.test.ts": "test b\n" }),
    );
    // The new test must fail on the old code.
    fake.script.tests.push(ran(1, "red on the old code"));
    fake.reverify.mockResolvedValueOnce(rebuiltAs(fake, true));
    expect(await repair()).toEqual({
      node_id: "1.1",
      attempts: 1,
      repaired: true,
      spend: SPEND,
      changed: ["1.1.2"],
      tests_added: ["b.test.ts"],
    });
    expect(fake.briefs).toEqual([repairBrief(target(), nodeOf(fake))]);
    expect(fake.reverify.mock.calls[0]?.[1]?.node_ids).toEqual(CLOSURE);
    expect(fake.builderRuns).toEqual([["builder", "/briefs/1.1.md"]]);
    // The recorded command, which names the new test, runs against the old code.
    expect(fake.testRuns).toEqual(["vitest run b.test.ts"]);
    expect(fake.files.get("b.ts")).toBe("fixed\n");
  });

  it("restores a changed test of the failing node and names it in the next note", async () => {
    const { fake, repair } = await setup();
    fake.script.costs.push(STALE, SPEND, SPEND);
    fake.script.builders.push(
      edits({
        "glue.test.ts": "hacked\n",
        "b.ts": "half\n",
        "b.test.ts": "t\n",
      }),
      edits({ "b.ts": "fixed\n" }),
    );
    // Both attempts must see the new test fail on the old code.
    fake.script.tests.push(ran(1, "red"), ran(1, "red"));
    fake.reverify
      .mockResolvedValueOnce(rebuiltAs(fake, false, RED))
      .mockResolvedValueOnce(rebuiltAs(fake, true));
    expect(await repair()).toEqual({
      node_id: "1.1",
      attempts: 2,
      repaired: true,
      spend: { usd: 1, runs: 2, input_tokens: 20, output_tokens: 40 },
      changed: ["1.1.2"],
      tests_added: ["b.test.ts"],
      restored: ["glue.test.ts"],
    });
    expect(fake.files.get("glue.test.ts")).toBe("test glue\n");
    expect(fake.briefs[1]).toBe(
      `${fake.briefs[0]}\n\n## Attempt 1 failed\n\nNode 1.1 failed its own tests after the change: ${RED}\nIA restored files you may not change: glue.test.ts`,
    );
  });

  it("fails with no reverify call when the builder changes nothing", async () => {
    const { fake, repair } = await setup();
    fake.script.builders.push(() => ok(ran(0, "nothing to do")));
    expect(await repair()).toEqual({
      node_id: "1.1",
      attempts: 1,
      repaired: false,
      reason: "The builder changed no listed file.\nnothing to do",
    });
    // The idle run halts the attempts, and the clean-up rebuilds nothing.
    expect(fake.builderRuns).toHaveLength(1);
    expect(fake.reverify).not.toHaveBeenCalled();
  });
});

describe("repairNode cancellation and rollback", () => {
  it("returns not_started when the builder cannot start", async () => {
    const { fake, repair } = await setup();
    fake.script.builders.push(() => refused("spawn builder ENOENT"));
    expect(await repair()).toEqual({
      node_id: "1.1",
      attempts: 0,
      repaired: false,
      not_started: true,
      reason: "The builder could not start: spawn builder ENOENT",
    });
    expect(fake.reverify).not.toHaveBeenCalled();
  });

  it("ends as cancelled and puts the files back", async () => {
    const { fake, repair } = await setup();
    const controller = new AbortController();
    fake.script.builders.push((written) => {
      written.set("b.ts", "half written\n");
      controller.abort();
      return refused("The builder was cancelled.");
    });
    expect(await repair(runOptions({ signal: controller.signal }))).toEqual({
      node_id: "1.1",
      attempts: 0,
      repaired: false,
      reason: "The run was cancelled.",
      restored: ["b.ts"],
    });
    expect(Object.fromEntries(fake.files)).toEqual(INITIAL);
  });

  it("touches nothing when the run is cancelled before it starts", async () => {
    const { fake, repair } = await setup();
    const controller = new AbortController();
    controller.abort();
    expect(await repair(runOptions({ signal: controller.signal }))).toEqual({
      node_id: "1.1",
      attempts: 0,
      repaired: false,
      reason: "The run was cancelled.",
    });
    expect([fake.snapshots, fake.briefs]).toEqual([[], []]);
  });

  it("puts every file back after the last failed attempt and rebuilds once more", async () => {
    const { fake, repair } = await setup();
    fake.script.builders.push(
      edits({ "a.ts": "fixed\n", "a.test.ts": "weaker\n" }),
      edits({ "a.ts": "fixed\n", "a.test.ts": "weaker\n" }),
    );
    // Both attempts fail at the old tests of leaf 1.1.1, before any rebuild.
    fake.script.tests.push(
      ran(1, "old tests broke"),
      ran(1, "old tests broke"),
    );
    expect(await repair()).toEqual({
      node_id: "1.1",
      attempts: 2,
      repaired: false,
      reason: "Node 1.1.1: its old tests fail on your change:\nold tests broke",
      restored: ["a.test.ts", "a.ts"],
    });
    expect(Object.fromEntries(fake.files)).toEqual(INITIAL);
    // Neither attempt reached the rebuild; the clean-up rebuilds the closure once.
    expect(fake.reverify).toHaveBeenCalledTimes(1);
    expect(fake.reverify.mock.calls[0]?.[1]?.node_ids).toEqual(CLOSURE);
  });

  it("stops after one run when IA cannot put the files back", async () => {
    const stuck = await repairSetup({
      probe: {
        snapshotFiles: async () =>
          ok({
            restore: async () => refused("the disk is gone"),
            changed: async () => ok([]),
          }),
      },
    });
    expect(
      await repairNode(stuck.context, target(), runOptions(), stuck.ports),
    ).toEqual({
      node_id: "1.1",
      attempts: 1,
      repaired: false,
      // The clean-up meets the same problem; the line is said once.
      reason: "IA could not put the files back: the disk is gone",
    });
    expect(stuck.builderRuns).toHaveLength(1);
  });
});
