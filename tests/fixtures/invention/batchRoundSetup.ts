import { expect, vi } from "vitest";
import type { InventionLedger } from "../../../src/domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../../src/domain/invention/inventionResults.js";
import type { InventionTestRunner } from "../../../src/domain/invention/inventionTestDiscovery.js";
import { ok } from "../../../src/domain/result.js";
import { submitBuildInWorkspace } from "../../../src/application/invention/InventionBuildSubmission.js";
import type { InventionBuildProbe } from "../../../src/application/invention/InventionBuildWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "../../../src/application/invention/InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "../../../src/application/invention/InventionServiceSupport.js";
import { startInWorkspace } from "../../../src/application/invention/InventionStartCommit.js";

export const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const changed = new Set<string>();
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
    integration: "none" as const,
    children: [
      { title: "Left", goal: "l" },
      { title: "Right", goal: "r" },
    ],
  },
};
export const report = (files: Record<string, "passed" | "failed">): string =>
  JSON.stringify({
    testResults: Object.entries(files).map(([name, status]) => ({
      name: `${WS}/${name}`,
      status,
    })),
  });
export const BATCH = {
  args: ["--reporter=json", "--outputFile={report}"],
  format: "vitest-json" as const,
};

export type Runner = InventionTestRunner;
const setup = (config: Runner | null) => {
  changed.clear();
  const ledgers = new Map<string, InventionLedger>();
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
  };
  const runTest = vi.fn(async () => ok(passRun));
  const runReport = vi.fn(
    async (): Promise<
      ReturnType<NonNullable<InventionBuildProbe["runReport"]>> extends Promise<
        infer R
      >
        ? R
        : never
    > => ok({ run: { ...passRun, duration_ms: 7 }, report: null }),
  );
  const probe: InventionBuildProbe = {
    measure: async (_ws, paths) =>
      ok(
        paths.map((path) => ({
          path,
          sha256: (changed.has(path) ? "b" : "a").repeat(64),
          loc: 5,
        })),
      ),
    runTest,
    runReport,
  };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  const configured: InventionServiceContext = {
    ...context,
    store: {
      ...store,
      readConfig: async () =>
        ok(config === null ? {} : { test_runner: config }),
    },
  };
  return { context, configured, runTest, runReport, ledgers };
};

export const staleSiblings = async (config: Runner | null) => {
  const state = setup(config);
  const { context } = state;
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of [know("1"), split, know("1.1"), know("1.2")])
    await changeInWorkspace(context, scope, command);
  await changeInWorkspace(context, scope, buildable("1.1"));
  await changeInWorkspace(context, scope, buildable("1.2"));
  for (const [id, file] of [
    ["1.1", "a.ts"],
    ["1.2", "b.ts"],
  ] as const) {
    const built = await submitBuildInWorkspace(context, {
      workspace: WS,
      node_id: id,
      files: [file],
      test_files: [`${file}.test.ts`],
      edited_files: [],
      require_red: false,
      test_command: ["runner", `${file}.test.ts`],
      timeout_ms: 1000,
    });
    expect(built.ok && built.value.build?.passed, id).toBe(true);
  }
  state.runTest.mockClear();
  changed.add("a.ts");
  changed.add("b.ts");
  return state;
};
export const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    limit: 50,
    require_red: false,
    timeout_ms: 1000,
    concurrency: 2,
    include_unbuilt: false,
    ...over,
  }) as never;
export const withReport = (
  state: Awaited<ReturnType<typeof staleSiblings>>,
  text: string | null,
) =>
  state.runReport.mockImplementation(async () =>
    ok({ run: { ...passRun, duration_ms: 7 }, report: text }),
  );

/** Two never-built leaves with planned files, where 1.2 depends on 1.1 and so starts out waiting. */
export const unbuiltChain = async (config: Runner) => {
  const state = setup(config);
  const tests = ["a.test.ts", "b.test.ts"];
  const probe: InventionBuildProbe = {
    ...state.configured.probe,
    listTests: async () => ok(tests),
    imports: async (_ws, paths) =>
      ok(
        new Map<string, readonly string[]>(
          (
            [
              ["a.test.ts", ["a.ts"]],
              ["b.test.ts", ["b.ts"]],
            ] satisfies [string, string[]][]
          ).filter(([path]) => paths.includes(path)),
        ),
      ),
  };
  const context = { ...state.context, probe };
  const configured = { ...state.configured, probe };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of [know("1"), split, know("1.1"), know("1.2")])
    await changeInWorkspace(context, scope, command);
  for (const [id, file, deps] of [
    ["1.1", "a.ts", []],
    ["1.2", "b.ts", ["1.1"]],
  ] as const) {
    const decided = buildable(id);
    await changeInWorkspace(context, scope, {
      ...decided,
      decision: { ...decided.decision, files: [file], depends_on: [...deps] },
    });
  }
  return { ...state, context, configured };
};
