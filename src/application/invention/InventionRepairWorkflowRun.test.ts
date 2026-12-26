import { describe, expect, it, vi } from "vitest";

import { defectId } from "../../domain/invention/inventionDefects.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import {
  BUILDER,
  defectRow,
  repairFake,
  repairRequest,
} from "./InventionRepairWorkflow.fixture.js";
import type { RepairNodePort } from "./InventionRepairWorkflow.js";
import { repairNodes, type RepairSite } from "./InventionRepairWorkflowRun.js";

// The loop of a repair call: the stops, the journal rows, the defect settling and the skipped
// nodes. The refusals, the preview and the selection are in InventionRepairWorkflow.test.ts.

type Fake = Awaited<ReturnType<typeof repairFake>>;

const SPEND: InventionSpend = {
  usd: 0.5,
  runs: 1,
  input_tokens: 0,
  output_tokens: 0,
};

/** A repair port that repairs every node in one attempt; a test replaces an answer. */
const repairing = () =>
  vi.fn<RepairNodePort>(async (_context, target) => ({
    node_id: target.node_id,
    attempts: 1,
    repaired: true,
  }));

/** Run the loop over the two failing splits of the fake workspace, with the given entries and signal. */
const runWith = async (
  fake: Fake,
  repair: RepairNodePort,
  over: Record<string, unknown> = {},
  at: {
    readonly entries?: RepairSite["entries"];
    readonly signal?: AbortSignal;
  } = {},
) =>
  repairNodes({
    context: fake.context,
    request: repairRequest({ apply: true, ...over }),
    ports: { repair },
    entries: at.entries ?? [{ node_id: "1.1" }, { node_id: "1.2" }],
    ready: { builder: BUILDER, command: ["builder", "--brief"] },
    signal: at.signal,
  });

describe("repairNodes stops", () => {
  it("repairs the selected nodes in order and stops at the limit", async () => {
    const fake = await repairFake();
    const repair = repairing();
    const limited = await runWith(fake, repair, { limit: 1 });
    if (!limited.ok) throw limited.error;
    expect(limited.value.repair.nodes.map((node) => node.node_id)).toEqual([
      "1.1",
    ]);
    expect(limited.value.repair.stopped).toBe("limit");
    expect(limited.value.limitations).toContain(
      "The limit was reached; repeat the call for the failing nodes that are left.",
    );
    const all = await runWith(fake, repair, { limit: 5 });
    if (!all.ok) throw all.error;
    expect(all.value.repair.nodes.map((node) => node.node_id)).toEqual([
      "1.1",
      "1.2",
    ]);
    expect(all.value.repair.stopped).toBe("done");
    expect(all.value).not.toHaveProperty("limitations");
  });

  it("stops at the budget after the first node", async () => {
    const fake = await repairFake();
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 1,
      repaired: true,
      spend: SPEND,
    }));
    const result = await runWith(fake, repair, { limit: 5, max_usd: 0.6 });
    if (!result.ok) throw result.error;
    expect(result.value.repair.nodes.map((node) => node.node_id)).toEqual([
      "1.1",
    ]);
    expect(result.value.repair.stopped).toBe("budget");
    expect(repair.mock.calls[0]?.[2].budget).toMatchObject({
      maxUsd: 0.6,
      spent: { usd: 0, runs: 0 },
    });
    expect(result.value.spend).toEqual(SPEND);
    expect(result.value.limitations).toContain(
      "The builder spend reached max_usd, so IA stopped repairing.",
    );
  });

  it("stops when the builder could not start", async () => {
    const fake = await repairFake();
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 0,
      repaired: false,
      reason: "The builder could not start: spawn ENOENT",
      not_started: true,
    }));
    const result = await runWith(fake, repair, { limit: 5 });
    if (!result.ok) throw result.error;
    expect(result.value.repair.nodes).toEqual([
      {
        node_id: "1.1",
        attempts: 0,
        repaired: false,
        reason: "The builder could not start: spawn ENOENT",
        not_started: true,
      },
    ]);
    expect(result.value.repair.stopped).toBe("not_started");
    expect(result.value.limitations).toContain(
      "Node 1.1 was not repaired: The builder could not start: spawn ENOENT",
    );
    expect(result.value.limitations).toContain(
      "The builder could not start, so IA stopped; fix it and rerun.",
    );
    expect(fake.journal[0]).toMatchObject({
      kind: "builder",
      node_id: "1.1",
      ok: false,
      not_started: true,
    });
  });

  it("ends cancelled on an aborted signal", async () => {
    const fake = await repairFake();
    const repair = repairing();
    const controller = new AbortController();
    controller.abort();
    const result = await runWith(
      fake,
      repair,
      { limit: 5 },
      {
        signal: controller.signal,
      },
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair).toEqual({
      nodes: [],
      stopped: "cancelled",
      skipped: [],
    });
    expect(repair).not.toHaveBeenCalled();
  });
});

describe("repairNodes outcomes", () => {
  it("journals one row per outcome", async () => {
    const fake = await repairFake();
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 2,
      repaired: target.node_id === "1.1",
      ...(target.node_id === "1.2" && { reason: "The tests still fail." }),
      spend: SPEND,
    }));
    const result = await runWith(fake, repair, { limit: 5 });
    if (!result.ok) throw result.error;
    expect(fake.journal).toHaveLength(2);
    expect(fake.journal[0]).toMatchObject({
      operation: "repair_invention",
      kind: "builder",
      node_id: "1.1",
      attempts: 2,
      ok: true,
      usd: SPEND.usd,
    });
    expect(fake.journal[1]).toMatchObject({
      node_id: "1.2",
      ok: false,
      reason: "The tests still fail.",
    });
  });

  it("settles the defect cases of a repaired node", async () => {
    const fake = await repairFake({
      defects: [defectRow("a.c", { node_id: "1.1", owner: "1.1.1" })],
    });
    const result = await runWith(
      fake,
      repairing(),
      { limit: 5 },
      {
        entries: [
          {
            node_id: "1.1",
            suspects: ["1.1.1"],
            ids: [defectId("diff", "a.c")],
          },
        ],
      },
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair.nodes).toEqual([
      { node_id: "1.1", attempts: 1, repaired: true },
    ]);
    expect(fake.defectBatches).toHaveLength(1);
    expect(fake.defectBatches[0]?.[0]).toMatchObject({
      id: defectId("diff", "a.c"),
      state: "repaired",
      note: "repaired through node 1.1",
    });
  });

  it("skips a node whose target cannot be built", async () => {
    const fake = await repairFake();
    const repair = repairing();
    const result = await runWith(
      fake,
      repair,
      { limit: 5 },
      {
        entries: [{ node_id: "1.1.1" }],
      },
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair).toEqual({
      nodes: [],
      stopped: "done",
      skipped: [
        {
          node_id: "1.1.1",
          reason:
            "Node 1.1.1 passes now; call reverify_invention to record it.",
        },
      ],
    });
    expect(repair).not.toHaveBeenCalled();
  });
});
