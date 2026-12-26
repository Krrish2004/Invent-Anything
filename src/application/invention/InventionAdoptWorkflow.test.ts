import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { ok } from "../../domain/result.js";
import { adoptInWorkspace } from "./InventionAdoptWorkflow.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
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
const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge: { what_it_is: "x", what_it_does: "y", sources },
});
const buildable = (node_id: string, file: string) => ({
  kind: "decide" as const,
  node_id,
  decision: {
    kind: "buildable" as const,
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files: [file],
  },
});
const runner = { test_runner: { command: ["run-tests"] } };

const setup = (probeOver: Partial<InventionBuildProbe> = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
    readConfig: async () => ok(runner),
  };
  const runTest = vi.fn(async () => ok(passRun));
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 30 }))),
    runTest,
    imports: async () => ok(new Map([["src/new.test.ts", ["src/new.ts"]]])),
    listTests: async () => ok(["src/new.test.ts", "src/a.test.ts"]),
    describeSource: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          doc: "Does the new thing.",
          exports: [{ signature: "run(): void", doc: "Run." }],
          imports: [],
        })),
      ),
    ...probeOver,
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, write, runTest };
};
const builtTree = async (probeOver: Partial<InventionBuildProbe> = {}) => {
  const state = setup(probeOver);
  const { context } = state;
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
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
  for (const command of [know("1"), split, know("1.1"), know("1.2")])
    await changeInWorkspace(context, scope, command);
  await changeInWorkspace(context, scope, buildable("1.1", "src/a.ts"));
  await changeInWorkspace(context, scope, buildable("1.2", "src/b.ts"));
  for (const [id, file] of [
    ["1.1", "src/a.ts"],
    ["1.2", "src/b.ts"],
    ["1", "src/g.ts"],
  ] as const) {
    const built = await submitBuildInWorkspace(context, {
      workspace: WS,
      node_id: id,
      files: [file],
      test_files: [file.replace(".ts", ".test.ts")],
      edited_files: [],
      require_red: false,
      test_command: ["true"],
      timeout_ms: 1000,
    });
    expect(built.ok && built.value.build?.passed, id).toBe(true);
  }
  state.runTest.mockClear();
  return state;
};
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    files: ["src/new.ts"],
    apply: false,
    build: true,
    require_red: false,
    concurrency: 1,
    ...over,
  }) as never;

describe("adoptInWorkspace", () => {
  it("previews placements and discovered tests, writing nothing", async () => {
    const { context, write } = await builtTree();
    write.mockClear();
    const result = await adoptInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.placements).toHaveLength(1);
    const leaf = result.value.placements?.[0]?.leaf_id;
    expect(result.value.adopted).toEqual([
      { leaf_id: leaf, path: "src/new.ts", tests: ["src/new.test.ts"] },
    ]);
    expect(write).not.toHaveBeenCalled();
  });

  it("with apply and no build, decides the new leaf ready to build with knowledge", async () => {
    const { context, ledgers, runTest } = await builtTree();
    const result = await adoptInWorkspace(
      context,
      request({ apply: true, build: false }),
    );
    if (!result.ok) throw result.error;
    const leaf = result.value.adopted?.[0]?.leaf_id ?? "";
    const node = (ledgers.get(WS) as InventionLedger).nodes[leaf];
    expect(node?.knowledge?.what_it_is).toBeDefined();
    expect(node?.decision).toMatchObject({
      kind: "buildable",
      files: ["src/new.ts"],
    });
    expect(
      inventionStatuses(ledgers.get(WS) as InventionLedger).get(leaf),
    ).toBe("ready_to_build");
    expect(runTest).not.toHaveBeenCalled();
  });

  it("with build, builds the new leaf with discovered tests and completes", async () => {
    const { context, ledgers, runTest } = await builtTree();
    const result = await adoptInWorkspace(context, request({ apply: true }));
    if (!result.ok) throw result.error;
    const leaf = result.value.adopted?.[0]?.leaf_id ?? "";
    expect(result.value.rebuilt).toContainEqual({
      node_id: leaf,
      passed: true,
    });
    expect(result.value.remaining).toEqual([]);
    expect(result.value.phase).toBe("complete");
    expect(runTest).toHaveBeenCalledWith(
      WS,
      ["run-tests", "src/new.test.ts"],
      expect.anything(),
      undefined,
    );
    const node = (ledgers.get(WS) as InventionLedger).nodes[leaf];
    expect(node?.build?.test_files.map((f) => f.path)).toEqual([
      "src/new.test.ts",
    ]);
  });

  it("stops at a failing test with a limitation", async () => {
    const { context, runTest } = await builtTree();
    runTest.mockResolvedValue(ok({ ...passRun, exit_code: 1 }));
    const result = await adoptInWorkspace(context, request({ apply: true }));
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt?.every((r) => !r.passed)).toBe(true);
    expect(result.value.limitations?.[0]).toContain("tests failed");
    expect(result.value.phase).not.toBe("complete");
  });

  it("refuses when the probe lacks ports", async () => {
    const { context } = await builtTree();
    const probe = {
      ...context.probe,
      describeSource: undefined,
      listTests: undefined,
    } as unknown as InventionBuildProbe;
    const result = await adoptInWorkspace({ ...context, probe }, request());
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !result.ok && (result.error as AnalysisInputError).userMessage,
    ).toContain("describeSource, listTests");
  });
});
