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

/** What the leaf's first build submits, and the workspace runner when the store keeps a config. */
interface FirstBuild {
  readonly files: string[];
  readonly test_files: string[];
  readonly runner?: string[];
}
const TS_LEAF: FirstBuild = { files: ["a.ts"], test_files: ["a.ts.test.ts"] };
const KERNEL_LEAF: FirstBuild = {
  files: ["arch/y.c", "src/y.c"],
  test_files: ["tests/test_y.c"],
  runner: ["make", "test"],
};

const builtLeaf = async (
  command: string[],
  listed: () => string[],
  first: FirstBuild = TS_LEAF,
) => {
  const ledgers = new Map<string, InventionLedger>();
  const { runner } = first;
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    ...(runner !== undefined && {
      readConfig: async () => ok({ test_runner: { command: runner } }),
    }),
  };
  const runTest = vi.fn(async () => ok(pass));
  const probe: InventionBuildProbe = {
    measure: async (_w, paths) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
    runTest,
    changedSince: async () => ok(["a.test.ts"]),
    listTests: async () => ok(listed()),
  };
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
      estimated_loc: 5,
      depends_on: [],
    },
  });
  await submitBuildInWorkspace(context, {
    workspace: WS,
    node_id: "1",
    files: first.files,
    test_files: first.test_files,
    edited_files: [],
    require_red: false,
    test_command: command,
    timeout_ms: 1000,
  });
  runTest.mockClear();
  return { context, runTest, ledgers };
};
const request = (over: Record<string, unknown> = {}) =>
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

describe("reverify with a new colocated test", () => {
  it("rebuilds the leaf with the new test and a rewritten command tail", async () => {
    const { context, runTest, ledgers } = await builtLeaf(
      ["t", "a.ts.test.ts"],
      () => ["a.ts.test.ts", "a.test.ts"],
    );
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect((result.value.rebuilt ?? []).map((r) => r.node_id)).toEqual(["1"]);
    expect(runTest).toHaveBeenCalledWith(
      WS,
      ["t", "a.ts.test.ts", "a.test.ts"],
      1000,
      undefined,
    );
    const build = ledgers.get(WS)?.nodes["1"]?.build;
    expect(build?.test_files.map((f) => f.path)).toEqual([
      "a.ts.test.ts",
      "a.test.ts",
    ]);
  });

  it("keeps a custom command and records the new file", async () => {
    const { context, runTest, ledgers } = await builtLeaf(["true"], () => [
      "a.ts.test.ts",
      "a.test.ts",
    ]);
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(runTest).toHaveBeenCalledWith(WS, ["true"], 1000, undefined);
    expect(
      ledgers.get(WS)?.nodes["1"]?.build?.test_files.map((f) => f.path),
    ).toContain("a.test.ts");
  });

  it("selects the leaf for changed_since when the new test is new since the ref", async () => {
    const { context } = await builtLeaf(["t", "a.ts.test.ts"], () => [
      "a.ts.test.ts",
      "a.test.ts",
    ]);
    const result = await reverifyInWorkspace(
      context,
      request({ changed_since: "HEAD~1" }),
    );
    if (!result.ok) throw result.error;
    expect((result.value.rebuilt ?? []).map((r) => r.node_id)).toEqual(["1"]);
  });

  it("does nothing when no new colocated test exists", async () => {
    const { context, runTest } = await builtLeaf(["t", "a.ts.test.ts"], () => [
      "a.ts.test.ts",
    ]);
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt ?? []).toEqual([]);
    expect(runTest).not.toHaveBeenCalled();
  });
});

describe("reverify with a new kernel boot test", () => {
  const hostCommand = ["make", "test", "tests/test_y.c"];
  const withBootTest = () => ["tests/test_y.c", "tests/boot_y.c"];

  it("rebuilds the leaf with a chained command and records the expect file", async () => {
    const { context, runTest, ledgers } = await builtLeaf(
      hostCommand,
      withBootTest,
      KERNEL_LEAF,
    );
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([{ node_id: "1", passed: true }]);
    expect(runTest).toHaveBeenCalledTimes(1);
    expect(runTest).toHaveBeenCalledWith(
      WS,
      ["sh", "-c", "make test tests/test_y.c && make boot TEST=y"],
      1000,
      undefined,
    );
    const build = ledgers.get(WS)?.nodes["1"]?.build;
    expect(build?.test_files.map((f) => f.path)).toEqual([
      "tests/test_y.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
    ]);
    expect(build?.files.map((f) => f.path)).toEqual(KERNEL_LEAF.files);
  });

  it("keeps the planner's own command and still records both boot files", async () => {
    const { context, runTest, ledgers } = await builtLeaf(
      ["make", "check"],
      withBootTest,
      KERNEL_LEAF,
    );
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(runTest).toHaveBeenCalledWith(
      WS,
      ["make", "check"],
      1000,
      undefined,
    );
    const build = ledgers.get(WS)?.nodes["1"]?.build;
    expect(build?.test_files.map((f) => f.path)).toEqual([
      "tests/test_y.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
    ]);
  });
});
