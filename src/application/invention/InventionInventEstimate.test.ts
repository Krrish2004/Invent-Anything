import { describe, expect, it } from "vitest";

import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import {
  nestedLeaf,
  parentLedger,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { nextBuilderModel } from "./InventionInventEstimate.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];

const setup = async (
  builder: Record<string, unknown> | undefined,
  locs: readonly number[],
  builderByModel?: Record<
    string,
    { usd: number; runs: number; passed: number }
  >,
) => {
  let ledger: InventionLedger | null = null;
  const config = {
    test_runner: { command: ["vitest", "run"] },
    ...(builder !== undefined && {
      builder: { concurrency: 1, timeout_ms: 1000, attempts: 2, ...builder },
    }),
  } as InventionWorkspaceConfig;
  const store = {
    read: async () => ok(ledger),
    write: async (_ws: string, next: InventionLedger) => {
      ledger = next;
      return ok(null);
    },
    readConfig: async () => ok(config),
    readCostHistory: async () =>
      ok({
        history: {
          planner: { usd: 0, runs: 0 },
          builder: { usd: 0, runs: 0 },
          ...(builderByModel && { builder_by_model: builderByModel }),
        },
      }),
  } as unknown as InventionLedgerStore;
  const context: InventionServiceContext = {
    store,
    probe: {} as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  await changeInWorkspace(context, scope, {
    kind: "record_knowledge",
    node_id: "1",
    knowledge: { what_it_is: "x", what_it_does: "y", sources },
  });
  if (locs.length === 1)
    await changeInWorkspace(context, scope, {
      kind: "decide",
      node_id: "1",
      decision: {
        kind: "buildable",
        interface: "i",
        approach: "a",
        test_plan: "t",
        estimated_loc: locs[0]!,
        depends_on: [],
        files: ["a.ts"],
      },
    });
  return { context };
};

const routed = { preset: "claude", model: "opus", small_model: "haiku" };

describe("nextBuilderModel", () => {
  it("is the small model when every waiting leaf is small", async () => {
    const { context } = await setup(routed, [10]);
    expect(await nextBuilderModel(context, WS)).toBe("haiku");
  });

  it("is the normal model when a waiting leaf is larger than small_loc", async () => {
    const { context } = await setup(routed, [41]);
    expect(await nextBuilderModel(context, WS)).toBe("opus");
  });

  it("is the normal model without a small_model, and the default model when none is named", async () => {
    const plain = await setup({ preset: "claude", model: "opus" }, [10]);
    expect(await nextBuilderModel(plain.context, WS)).toBe("opus");
    const unnamed = await setup({ preset: "claude" }, [10]);
    expect(await nextBuilderModel(unnamed.context, WS)).toBe("sonnet");
  });

  it("is the normal model when nothing is waiting to be built", async () => {
    const { context } = await setup(routed, [10, 10]);
    expect(await nextBuilderModel(context, WS)).toBe("opus");
  });

  it("does not price a nested leaf as a small builder job", async () => {
    const { context } = await setup({ ...routed, small_loc: 120 }, []);
    const ledger = parentLedger(nestedLeaf("mm"));
    const store = { ...context.store, read: async () => ok(ledger) };
    expect(await nextBuilderModel({ ...context, store }, WS)).toBe("opus");
  });

  it("is nothing for a command builder or without a builder", async () => {
    const command = await setup({ command: ["b"], small_model: "haiku" }, [10]);
    expect(await nextBuilderModel(command.context, WS)).toBeUndefined();
    const none = await setup(undefined, [10]);
    expect(await nextBuilderModel(none.context, WS)).toBeUndefined();
  });

  it("agrees with dispatch: a 100-line leaf is small only with a good record", async () => {
    const good = { haiku: { usd: 1, runs: 10, passed: 9 } };
    const earned = await setup({ ...routed, small_loc: 60 }, [100], good);
    expect(await nextBuilderModel(earned.context, WS)).toBe("haiku");
    const none = await setup({ ...routed, small_loc: 60 }, [100]);
    expect(await nextBuilderModel(none.context, WS)).toBe("opus");
  });
});
