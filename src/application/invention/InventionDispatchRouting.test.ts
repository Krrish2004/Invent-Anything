import { describe, expect, it, vi } from "vitest";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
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
const passing = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const builder = {
  concurrency: 1,
  timeout_ms: 1000,
  attempts: 1,
  preset: "claude",
  model: "opus",
  small_model: "haiku",
  small_loc: 60,
};

const setup = async (loc: number, passed: number | undefined) => {
  let ledger: InventionLedger | null = null;
  let claims: InventionClaim[] = [];
  const store = {
    read: async () => ok(ledger),
    write: async (_ws: string, next: InventionLedger) => {
      ledger = next;
      return ok(null);
    },
    readConfig: async () =>
      ok({
        test_runner: { command: ["vitest"] },
        builder,
      } as InventionWorkspaceConfig),
    ...(passed !== undefined && {
      readCostHistory: async () =>
        ok({
          history: {
            planner: { usd: 0, runs: 0 },
            builder: { usd: 0, runs: 10 },
            builder_by_model: { haiku: { usd: 1, runs: 10, passed } },
          },
        }),
    }),
    readClaims: async () => ok(claims),
    writeClaims: async (_ws: string, next: readonly InventionClaim[]) => {
      claims = [...next];
      return ok(null);
    },
    writeBrief: async (_ws: string, id: string) => ok(`/briefs/${id}.md`),
    writeBuildLog: async () => ok("/log"),
  } as unknown as InventionLedgerStore;
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
    runTest: vi.fn(async () => ok(passing)),
    redCheck: async () => ok({ ...passing, exit_code: 1 }),
    listTests: async () => ok(["a.test.ts"]),
    imports: async () => ok(new Map<string, readonly string[]>()),
    builderPreset: (_preset: string, model: string) => [
      "claude-builder",
      model,
    ],
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  await changeInWorkspace(context, scope, {
    kind: "record_knowledge",
    node_id: "1",
    knowledge: { what_it_is: "x", what_it_does: "y", sources },
  });
  await changeInWorkspace(context, scope, {
    kind: "decide",
    node_id: "1",
    decision: {
      kind: "buildable",
      interface: "i",
      approach: "a",
      test_plan: "t",
      estimated_loc: loc,
      depends_on: [],
      files: ["a.ts"],
    },
  });
  return context;
};

const dispatch = (context: InventionServiceContext, apply = true) =>
  dispatchInWorkspace(context, { workspace: WS, apply, limit: 50 } as never);

describe("dispatch routing by track record", () => {
  it("starts a 100-line leaf on the small model with a good record", async () => {
    const out = await dispatch(await setup(100, 9));
    expect(out.ok && out.value.dispatched?.[0]?.models).toEqual(["haiku"]);
    expect(out.ok && out.value.small_loc_used?.limit).toBe(120);
  });

  it("starts it on the normal model without a record, and still reports the limit", async () => {
    const out = await dispatch(await setup(100, undefined));
    expect(out.ok && out.value.dispatched?.[0]?.models).toEqual(["opus"]);
    expect(out.ok && out.value.small_loc_used?.limit).toBe(60);
  });

  it("reports the limit on a preview too", async () => {
    const out = await dispatch(await setup(10, 9), false);
    expect(out.ok && out.value.small_loc_used?.reason).toContain("9 of 10");
  });
});
