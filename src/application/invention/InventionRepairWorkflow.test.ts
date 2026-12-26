import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { ok } from "../../domain/result.js";
import {
  BUILDER,
  defectRow,
  repairFake,
  repairRequest,
  type RepairOverrides,
} from "./InventionRepairWorkflow.fixture.js";
import {
  repairInWorkspace,
  type RepairNodePort,
} from "./InventionRepairWorkflow.js";

// The refusals, the preview, the selection and the hand to the builder of repairInWorkspace.
// The loop itself, the journal, the budget and the defect settling are in
// InventionRepairWorkflowRun.test.ts.

/** The error of a call that must be refused, with the repair port never called. */
const refusal = async (
  over: RepairOverrides,
  request: Record<string, unknown>,
) => {
  const fake = await repairFake(over);
  const ports = {
    repair: vi.fn<RepairNodePort>(async () => ({
      node_id: "1",
      attempts: 1,
      repaired: true,
    })),
  };
  const result = await repairInWorkspace(
    fake.context,
    repairRequest(request),
    ports,
  );
  expect(ports.repair).not.toHaveBeenCalled();
  if (result.ok) throw new Error("The call was not refused.");
  return result.error;
};

describe("repairInWorkspace refusals", () => {
  it("refuses a change order without exactly one node id and the suspects", async () => {
    const cases: Record<string, unknown>[] = [
      { change: "Report the line." },
      {
        change: "Report the line.",
        node_ids: ["1.1", "1.2"],
        suspects: ["1.1.1"],
      },
      { change: "Report the line.", node_ids: ["1.1"] },
    ];
    for (const request of cases) {
      const error = await refusal({}, request);
      expect(error).toBeInstanceOf(AnalysisInputError);
      expect((error as AnalysisInputError).conformsToInputContract).toBe(true);
      expect(error.userMessage).toBe(
        "A change order needs exactly one node id and the suspects.",
      );
    }
  });

  it("refuses a named node that does not exist", async () => {
    const error = await refusal({}, { node_ids: ["1.1.1.1"] });
    expect(error.userMessage).toBe("Node 1.1.1.1 does not exist.");
  });

  it("refuses an applying call without a builder, a store without briefs and a probe without snapshots", async () => {
    const cases: [RepairOverrides, string][] = [
      [
        {
          store: {
            readConfig: async () => ok({ test_runner: { command: ["t"] } }),
          },
        },
        "Declare builder in .ia/config.json to repair.",
      ],
      [{ store: { writeBrief: undefined } }, "This store cannot write briefs."],
      [
        { probe: { snapshotFiles: undefined } },
        "This server cannot protect source files: the probe lacks snapshotFiles.",
      ],
    ];
    for (const [over, message] of cases) {
      const error = await refusal(over, { apply: true });
      expect(error).toBeInstanceOf(AnalysisInputError);
      expect((error as AnalysisInputError).conformsToInputContract).toBe(true);
      expect(error.userMessage).toBe(message);
    }
  });

  it("returns the error of the builder command as it is", async () => {
    const error = await refusal(
      {
        store: {
          readConfig: async () =>
            ok({
              test_runner: { command: ["t"] },
              builder: {
                preset: "claude",
                concurrency: 1,
                timeout_ms: 1000,
                attempts: 1,
              },
            }),
        },
      },
      { apply: true },
    );
    expect(error.userMessage).toBe(
      'This probe cannot expand the builder preset "claude".',
    );
  });
});

describe("repairInWorkspace preview", () => {
  it("previews the failing nodes and starts no process", async () => {
    const fake = await repairFake();
    const before = fake.runs.length;
    const ports = {
      repair: vi.fn<RepairNodePort>(async () => ({
        node_id: "1",
        attempts: 1,
        repaired: true,
      })),
    };
    const result = await repairInWorkspace(
      fake.context,
      repairRequest(),
      ports,
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair).toEqual({
      nodes: [],
      stopped: "done",
      skipped: [],
      preview: [
        {
          node_id: "1.1",
          command: ["glue-test"],
          // The two leaves score alike, and equal scores rank the newest build first.
          suspects: ["1.1.2", "1.1.1"],
          omitted: 0,
        },
        {
          node_id: "1.2",
          command: ["glue-test"],
          suspects: ["1.2.2", "1.2.1"],
          omitted: 0,
        },
      ],
    });
    expect(fake.runs).toHaveLength(before);
    expect(ports.repair).not.toHaveBeenCalled();
  });

  it("previews a change order with its named suspects", async () => {
    const fake = await repairFake();
    const result = await repairInWorkspace(
      fake.context,
      repairRequest({
        change: "Report the line.",
        node_ids: ["1.1"],
        suspects: ["1.1.2"],
      }),
      {
        repair: vi.fn<RepairNodePort>(async () => ({
          node_id: "1",
          attempts: 1,
          repaired: true,
        })),
      },
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair.preview).toEqual([
      {
        node_id: "1.1",
        command: ["glue-test"],
        suspects: ["1.1.2"],
        omitted: 0,
      },
    ]);
  });
});

describe("repairInWorkspace selection", () => {
  it("skips a node that passes now with its reason", async () => {
    const fake = await repairFake();
    const ports = {
      repair: vi.fn<RepairNodePort>(async () => ({
        node_id: "1",
        attempts: 1,
        repaired: true,
      })),
    };
    const result = await repairInWorkspace(
      fake.context,
      repairRequest({ node_ids: ["1.1.1"], apply: true }),
      ports,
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
    expect(result.value.limitations).toContain(
      "Node 1.1.1 was skipped: Node 1.1.1 passes now; call reverify_invention to record it.",
    );
    expect(ports.repair).not.toHaveBeenCalled();
  });

  it("handles a repeated named id once", async () => {
    const fake = await repairFake();
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 1,
      repaired: true,
    }));
    const result = await repairInWorkspace(
      fake.context,
      repairRequest({ node_ids: ["1.1", "1.1"], apply: true }),
      { repair },
    );
    if (!result.ok) throw result.error;
    expect(repair).toHaveBeenCalledTimes(1);
    expect(result.value.repair.nodes).toHaveLength(1);
  });
});

describe("repairInWorkspace apply", () => {
  it("hands the builder the configured command and max_repairs attempts", async () => {
    const fake = await repairFake();
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 1,
      repaired: true,
    }));
    const result = await repairInWorkspace(
      fake.context,
      repairRequest({ node_ids: ["1.1"], apply: true, max_repairs: 3 }),
      { repair },
    );
    if (!result.ok) throw result.error;
    const [context, target, run] = repair.mock.calls[0] ?? [];
    expect(context).toBe(fake.context);
    expect(target?.node_id).toBe("1.1");
    expect(target?.failure).toEqual({
      command: ["glue-test"],
      output: "integration broke",
    });
    expect(run?.builder).toEqual({ ...BUILDER, attempts: 3 });
    expect(run?.command).toEqual(["builder", "--brief"]);
    expect(result.value.repair.nodes).toEqual([
      { node_id: "1.1", attempts: 1, repaired: true },
    ]);
    expect(result.value.repair.stopped).toBe("done");
    expect(
      fake.events
        .filter((event) => event.operation === "repair_invention")
        .map((event) => [event.event, event.done, event.node_id]),
    ).toEqual([
      ["repairing", 0, "1.1"],
      ["repaired", 1, "1.1"],
    ]);
  });
});

describe("repairInWorkspace defects", () => {
  const withDefect = async () => {
    const fake = await repairFake({
      defects: [defectRow("a.c", { node_id: "1.1", owner: "1.1.1" })],
    });
    return fake;
  };

  it("takes the nodes of the open defects with their owner as the one suspect", async () => {
    const fake = await withDefect();
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 1,
      repaired: true,
    }));
    const result = await repairInWorkspace(
      fake.context,
      repairRequest({ defects: true, apply: true }),
      { repair },
    );
    if (!result.ok) throw result.error;
    const [, target] = repair.mock.calls[0] ?? [];
    expect(target?.node_id).toBe("1.1");
    expect(target?.suspects.map((suspect) => suspect.node_id)).toEqual([
      "1.1.1",
    ]);
    expect(result.value.repair.nodes).toEqual([
      { node_id: "1.1", attempts: 1, repaired: true },
    ]);
  });

  it("settles the cases of a repaired node", async () => {
    const fake = await withDefect();
    const result = await repairInWorkspace(
      fake.context,
      repairRequest({ defects: true, apply: true }),
      {
        repair: vi.fn<RepairNodePort>(async (_context, target) => ({
          node_id: target.node_id,
          attempts: 1,
          repaired: true,
        })),
      },
    );
    if (!result.ok) throw result.error;
    expect(fake.defectBatches).toHaveLength(1);
    expect(fake.defectBatches[0]?.[0]).toMatchObject({
      id: defectRow("a.c").id,
      state: "repaired",
      note: "repaired through node 1.1",
    });
  });

  it("does not settle the cases of a node whose repair failed", async () => {
    const fake = await withDefect();
    const result = await repairInWorkspace(
      fake.context,
      repairRequest({ defects: true, apply: true }),
      {
        repair: vi.fn<RepairNodePort>(async (_context, target) => ({
          node_id: target.node_id,
          attempts: 1,
          repaired: false,
          reason: "The failing command still fails.",
        })),
      },
    );
    if (!result.ok) throw result.error;
    expect(fake.defectBatches).toEqual([]);
  });
});
