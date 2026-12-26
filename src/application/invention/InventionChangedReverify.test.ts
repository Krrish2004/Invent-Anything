import { describe, expect, it, vi } from "vitest";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const pass = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge: { what_it_is: "x", what_it_does: "y", sources },
});
const buildable = (node_id: string) => ({
  kind: "decide" as const,
  node_id,
  decision: {
    kind: "buildable" as const,
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  },
});
const split = {
  kind: "decide" as const,
  node_id: "1",
  decision: {
    kind: "split" as const,
    glue: "join",
    children: [
      { title: "Left", goal: "l" },
      { title: "Right", goal: "r" },
    ],
  },
};
const submit = (node_id: string, file: string) => ({
  workspace: WS,
  node_id,
  files: [file],
  test_files: [`${file}.test.ts`],
  edited_files: [],
  require_red: false,
  test_command: ["true"],
  timeout_ms: 1000,
});

/** Two built leaves, both stale afterwards because every measured digest changes. */
const staleTree = async (changedSince: string[]) => {
  const ledgers = new Map<string, InventionLedger>();
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
  };
  let digest = "a";
  const measure = async (_w: string, paths: readonly string[]) =>
    ok(paths.map((path) => ({ path, sha256: digest.repeat(64), loc: 5 })));
  const runTest = vi.fn(async () => ok(pass));
  const probe: InventionBuildProbe = {
    measure,
    runTest,
    changedSince: async () => ok(changedSince),
  };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of [know("1"), split, know("1.1"), know("1.2")])
    await changeInWorkspace(context, scope, command);
  await changeInWorkspace(context, scope, buildable("1.1"));
  await changeInWorkspace(context, scope, buildable("1.2"));
  await submitBuildInWorkspace(context, submit("1.1", "a.ts"));
  await submitBuildInWorkspace(context, submit("1.2", "b.ts"));
  digest = "b";
  runTest.mockClear();
  return { context, runTest };
};
const request = (over: Record<string, unknown>) =>
  ({
    workspace: WS,
    limit: 50,
    require_red: false,
    timeout_ms: 1000,
    concurrency: 1,
    include_unbuilt: false,
    keep_going: false,
    ...over,
  }) as never;

describe("reverify with changed_since on stale leaves", () => {
  it("rebuilds the changed leaf and leaves the other stale one alone", async () => {
    const { context } = await staleTree(["a.ts"]);
    const result = await reverifyInWorkspace(
      context,
      request({ changed_since: "HEAD~1" }),
    );
    if (!result.ok) throw result.error;
    expect((result.value.rebuilt ?? []).map((r) => r.node_id)).toEqual(["1.1"]);
    expect(result.value.remaining).not.toContain("1.2");
  });

  it("unites a changed test file with node_ids", async () => {
    const { context } = await staleTree(["b.ts.test.ts"]);
    const result = await reverifyInWorkspace(
      context,
      request({ changed_since: "HEAD~1", node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect((result.value.rebuilt ?? []).map((r) => r.node_id).sort()).toEqual([
      "1.1",
      "1.2",
    ]);
  });
});
