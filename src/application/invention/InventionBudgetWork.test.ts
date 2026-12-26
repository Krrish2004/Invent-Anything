import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { err, ok } from "../../domain/result.js";
import { InventionMaintenanceService } from "./InventionMaintenanceService.js";
import {
  setup,
  builderConfig,
  scope,
} from "./InventionDispatchWorkflow.fixture.js";
import { harden, hardenFake } from "./InventionHardenWorkflow.fixture.js";
import {
  defectRow,
  repairFake,
  repairRequest,
} from "./InventionRepairWorkflow.fixture.js";
import {
  repairInWorkspace,
  type RepairNodePort,
} from "./InventionRepairWorkflow.js";
import type { RunJournalStore } from "./InventionRunJournal.js";

const spend = { usd: 0.5, runs: 1, input_tokens: 12, output_tokens: 4 };
const prior: InventionRunRow = {
  at: new Date().toISOString(),
  operation: "plan_invention",
  kind: "planner",
  node_id: "1",
  attempts: 1,
  ok: true,
  usd: 0.5,
};

const budget = (ceiling_usd = 1) => {
  const rows = [prior];
  const store = {
    readBudget: async () => ok({ ceiling_usd }),
    readRunRows: async () => ok({ rows }),
    appendRunRows: async (_ws: string, batch: readonly InventionRunRow[]) => {
      rows.push(...batch);
      return ok(null);
    },
  };
  return { store, rows };
};

const budgetWithFailedAppend = (operation: string) => {
  const { store, rows } = budget(2);
  const failure = new AnalysisInputError(operation, {
    userMessage: "journal storage unavailable",
  });
  const appendRunRows = vi
    .fn<NonNullable<RunJournalStore["appendRunRows"]>>(store.appendRunRows)
    .mockResolvedValueOnce(err(failure));
  return { store: { ...store, appendRunRows }, rows, appendRunRows };
};

describe("project budget inside paid workflows", () => {
  it("bounds an unpriced parallel batch and preserves the first row on a later read error", async () => {
    const env = await setup({
      config: builderConfig({ concurrency: 2 }),
      cost: spend,
    });
    const { store, rows } = budget();
    const failure = new AnalysisInputError("dispatch_invention", {
      userMessage: "claims unavailable",
    });
    const service = new InventionMaintenanceService({
      ...env.context,
      store: {
        ...env.context.store,
        ...store,
        readClaims: async () =>
          rows.length > 1 ? err(failure) : ok(env.claims()),
      },
    });
    const result = await service.dispatch({
      workspace: scope.workspace,
      apply: true,
    });
    expect(!result.ok && result.error).toBe(failure);
    expect(rows.slice(1)).toMatchObject([
      { kind: "builder", node_id: "1.1", usd: 0.5 },
    ]);
  });

  it("charges a strengthening once and gives the next leaf no room", async () => {
    const { store, rows } = budget();
    const fake = hardenFake(
      [{ "1.1": 1, "1.2": 1 }, { "1.1": 4 }, { "1.1": 4, "1.2": 1 }],
      { store },
    );
    fake.ports.strengthen.mockResolvedValueOnce({
      node_id: "1.1",
      attempts: 1,
      strengthened: true,
      spend,
    });
    const result = await harden(fake, { max_usd: 2 });
    expect(result.harden.stopped).toBe("budget");
    expect(fake.ports.strengthen).toHaveBeenCalledOnce();
    expect(fake.ports.strengthen.mock.calls[0]?.[1].budget?.maxUsd).toBe(0.5);
    expect(rows.slice(1)).toMatchObject([
      { operation: "harden_invention", node_id: "1.1", ok: true, usd: 0.5 },
    ]);
    expect(result.limitations?.join("\n")).toContain(".ia/budget.json");
  });

  it("stops hardening after the first journal failure and rebuilds the completed change", async () => {
    const { store, rows, appendRunRows } =
      budgetWithFailedAppend("harden_invention");
    const fake = hardenFake([{ "1.1": 1, "1.2": 1 }], { store });
    const first = { node_id: "1.1", attempts: 1, strengthened: true, spend };
    fake.ports.strengthen.mockResolvedValueOnce(first);

    const result = await harden(fake, { max_usd: 2 });

    expect(fake.ports.strengthen).toHaveBeenCalledOnce();
    expect(fake.ports.rebuild).toHaveBeenCalledOnce();
    expect(fake.ports.survey).toHaveBeenCalledOnce();
    expect(appendRunRows).toHaveBeenCalledOnce();
    expect(rows).toEqual([prior]);
    expect(result.harden).toMatchObject({
      stopped: "journal_error",
      leaves: [first],
      rounds: [{ strengthened: ["1.1"], still_weak: ["1.2"] }],
    });
    expect(result.spend).toEqual(spend);
    expect(result.limitations?.join("\n")).toContain(
      "journal storage unavailable",
    );
  });
});

describe("project budget during repair", () => {
  it("stops repair after the first journal failure and settles the repaired defect", async () => {
    const { store, rows, appendRunRows } =
      budgetWithFailedAppend("repair_invention");
    const { context, defectBatches } = await repairFake({
      store,
      defects: [
        defectRow("a.c", { node_id: "1.1", owner: "1.1.1" }),
        defectRow("c.c", { node_id: "1.2", owner: "1.2.1" }),
      ],
    });
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 1,
      repaired: true,
      spend,
    }));

    const result = await repairInWorkspace(
      context,
      repairRequest({ apply: true, defects: true, max_usd: 2 }),
      { repair },
    );

    if (!result.ok) throw result.error;
    expect(repair).toHaveBeenCalledOnce();
    expect(appendRunRows).toHaveBeenCalledOnce();
    expect(rows).toEqual([prior]);
    expect(result.value.repair).toMatchObject({
      stopped: "journal_error",
      nodes: [{ node_id: "1.1", repaired: true, spend }],
    });
    expect(defectBatches).toMatchObject([
      [{ node_id: "1.1", state: "repaired" }],
    ]);
    expect(result.value.spend).toEqual(spend);
    expect(result.value.limitations?.join("\n")).toContain(
      "journal storage unavailable",
    );
  });

  it("passes the smaller project allowance to repair and journals unsuccessful work", async () => {
    const { store, rows } = budget();
    const { context } = await repairFake({ store });
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 1,
      repaired: false,
      spend,
    }));
    const result = await repairInWorkspace(
      context,
      repairRequest({
        apply: true,
        node_ids: ["1.1", "1.2"],
      }),
      { repair },
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair.stopped).toBe("budget");
    expect(repair).toHaveBeenCalledOnce();
    expect(repair.mock.calls[0]?.[2].budget?.maxUsd).toBe(0.5);
    expect(rows.slice(1)).toMatchObject([
      { operation: "repair_invention", node_id: "1.1", ok: false, usd: 0.5 },
    ]);
  });

  it("keeps repair spend even if the final projection fails", async () => {
    const { store, rows } = budget();
    const fake = await repairFake({ store });
    const base = fake.context.store;
    const failure = new AnalysisInputError("repair_invention", {
      userMessage: "ledger unavailable",
    });
    const repair = vi.fn<RepairNodePort>(async (_context, target) => ({
      node_id: target.node_id,
      attempts: 1,
      repaired: true,
      spend,
    }));
    const context = {
      ...fake.context,
      store: {
        ...base,
        read: async (...args: Parameters<typeof base.read>) =>
          repair.mock.calls.length ? err(failure) : base.read(...args),
      },
    };
    const result = await repairInWorkspace(
      context,
      repairRequest({
        apply: true,
        node_ids: ["1.1"],
      }),
      { repair },
    );
    expect(!result.ok && result.error).toBe(failure);
    expect(rows.slice(1)).toMatchObject([
      { operation: "repair_invention", usd: 0.5 },
    ]);
  });
});
