import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { changedBuildNodes } from "./InventionBuildWorkflow.js";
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
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const source = {
  kind: "package" as const,
  ecosystem: "npm" as const,
  name: "zod",
  version: "4.0.5",
};

type Pin = { digest: string; detail: string } | { detail: string } | null;

const setup = () => {
  const ledgers = new Map<string, InventionLedger>();
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
  };
  const state = { pin: { digest: "d".repeat(64), detail: "locked" } as Pin };
  const pinOf = vi.fn(async () => ok(state.pin));
  const measure = vi.fn(async (_ws: string, paths: readonly string[]) =>
    ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
  );
  const runTest = vi.fn(async () => ok(passRun));
  const probe: InventionBuildProbe = { measure, runTest, pinOf };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, state, pinOf, runTest, measure, probe };
};
const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge: { what_it_is: "x", what_it_does: "y", sources },
});
const decision = (
  node_id: string,
  extra: object,
  depends_on: string[] = [],
) => ({
  kind: "decide" as const,
  node_id,
  decision: {
    kind: "buildable" as const,
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 1,
    depends_on,
    ...extra,
  },
});
const existing = (id: string) => decision(id, { existing: { source } });
const split = {
  kind: "decide" as const,
  node_id: "1",
  decision: {
    kind: "split" as const,
    glue: "join",
    children: [
      { title: "Lib", goal: "l" },
      { title: "App", goal: "r" },
    ],
  },
};
const submit = (node_id: string, files: string[] = []) => ({
  workspace: WS,
  node_id,
  files,
  test_files: files.length > 0 ? ["t.test.ts"] : [],
  edited_files: [],
  require_red: false,
  ...(files.length > 0 && { test_command: ["true"] }),
  timeout_ms: 1000,
});
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";
const request = () =>
  ({
    workspace: WS,
    limit: 50,
    require_red: false,
    timeout_ms: 1000,
    concurrency: 1,
    include_unbuilt: false,
  }) as never;

const lone = async () => {
  const state = setup();
  await startInWorkspace(state.context, {
    workspace: WS,
    name: "T",
    goal: "g",
  });
  for (const command of [know("1"), existing("1")])
    expect((await changeInWorkspace(state.context, scope, command)).ok).toBe(
      true,
    );
  return state;
};
const tree = async () => {
  const state = setup();
  const { context } = state;
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of [know("1"), split, know("1.1"), know("1.2")])
    await changeInWorkspace(context, scope, command);
  await changeInWorkspace(context, scope, existing("1.1"));
  await changeInWorkspace(context, scope, decision("1.2", {}, ["1.1"]));
  for (const [id, files] of [
    ["1.1", []],
    ["1.2", ["a.ts"]],
    ["1", ["g.ts"]],
  ] as const) {
    const built = await submitBuildInWorkspace(context, submit(id, [...files]));
    expect(built.ok && built.value.build?.passed, id).toBe(true);
  }
  return state;
};

describe("submitting an existing leaf", () => {
  it("completes with the pin as its interface digest, without resolving or running tests", async () => {
    const { context, ledgers, runTest, measure } = await lone();
    const result = await submitBuildInWorkspace(context, submit("1"));
    if (!result.ok) throw result.error;
    expect(result.value.build?.passed).toBe(true);
    expect(result.value.node?.status).toBe("complete");
    const build = ledgers.get(WS)?.nodes["1"]?.build;
    expect(build?.pin).toEqual({ digest: "d".repeat(64), detail: "locked" });
    expect(build?.files).toEqual([]);
    expect(build?.test_files).toEqual([]);
    expect(build?.test_command[0]).toBe("ia-pin");
    expect(runTest).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  it("refuses with existing_missing and writes nothing when no pin is found", async () => {
    const { context, ledgers, state } = await lone();
    const before = ledgers.get(WS);
    state.pin = { detail: "package-lock.json pins zod@4.0.1, not 4.0.5" };
    const result = await submitBuildInWorkspace(context, submit("1"));
    expect(result.ok).toBe(false);
    expect(message(result)).toContain("is not pinned in the workspace");
    expect(message(result)).toContain("zod@4.0.1");
    expect(ledgers.get(WS)).toBe(before);
    state.pin = null;
    expect((await submitBuildInWorkspace(context, submit("1"))).ok).toBe(false);
    expect(ledgers.get(WS)).toBe(before);
  });

  it("refuses files, test files and a probe without pinOf", async () => {
    const { context, ledgers } = await lone();
    const before = ledgers.get(WS);
    const withFiles = await submitBuildInWorkspace(
      context,
      submit("1", ["a.ts"]),
    );
    expect(message(withFiles)).toContain("files []");
    const noPorts: InventionServiceContext = {
      ...context,
      probe: { measure: context.probe.measure, runTest: context.probe.runTest },
    };
    const result = await submitBuildInWorkspace(noPorts, submit("1"));
    expect(message(result)).toContain("no pin adapter");
    expect(ledgers.get(WS)).toBe(before);
  });
});

describe("existing leaves go stale and reverify", () => {
  it("is not stale while the pin holds, and stale after the pin changes", async () => {
    const { context, ledgers, state, probe } = await lone();
    await submitBuildInWorkspace(context, submit("1"));
    const ledger = ledgers.get(WS) as InventionLedger;
    expect(await changedBuildNodes(probe, WS, ledger, ["1"])).toEqual([]);
    state.pin = { digest: "e".repeat(64), detail: "locked again" };
    expect(await changedBuildNodes(probe, WS, ledger, ["1"])).toEqual(["1"]);
    state.pin = { detail: "gone" };
    expect(await changedBuildNodes(probe, WS, ledger, ["1"])).toEqual(["1"]);
  });

  it("skips the re-check without pinOf", async () => {
    const { context, ledgers, state, probe } = await lone();
    await submitBuildInWorkspace(context, submit("1"));
    state.pin = { digest: "e".repeat(64), detail: "x" };
    const bare: InventionBuildProbe = {
      measure: probe.measure,
      runTest: probe.runTest,
    };
    const ledger = ledgers.get(WS) as InventionLedger;
    expect(await changedBuildNodes(bare, WS, ledger, ["1"])).toEqual([]);
  });

  it("reverify re-pins a stale existing leaf and completes", async () => {
    const { context, ledgers, state, runTest } = await lone();
    await submitBuildInWorkspace(context, submit("1"));
    state.pin = { digest: "e".repeat(64), detail: "locked again" };
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([{ node_id: "1", passed: true }]);
    expect(ledgers.get(WS)?.nodes["1"]?.build?.pin?.digest).toBe(
      "e".repeat(64),
    );
    expect(runTest).not.toHaveBeenCalled();
    const again = await reverifyInWorkspace(context, request());
    expect(again.ok && again.value.rebuilt).toEqual([]);
  });

  it("rebuilds dependents only when the pin digest changes", async () => {
    const { context, state } = await tree();
    state.pin = { digest: "d".repeat(64), detail: "same digest, new detail" };
    const quiet = await reverifyInWorkspace(context, request());
    expect(quiet.ok && quiet.value.rebuilt).toEqual([]);
    state.pin = { digest: "e".repeat(64), detail: "bumped" };
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt?.map((entry) => entry.node_id)).toEqual([
      "1.1",
      "1.2",
      "1",
    ]);
    expect(result.value.rebuilt?.every((entry) => entry.passed)).toBe(true);
  });
});
