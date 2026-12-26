import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { KERNEL_EXPECT } from "../../domain/invention/inventionBootTestCommand.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { err, ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { splitPlanned } from "./InventionDispatchSupport.js";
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
import { verifyInWorkspace } from "./InventionVerifyWorkflow.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const SERIAL = ["arch/serial.c", "arch/serial.h"];
const BOOT_TEST = "tests/boot_serial.c";
const BOOT_EXPECT = "tests/boot_serial.expect";
const BOOT_SERIAL = ["make", "boot", "TEST=serial"];
const BOOT_KERNEL = ["make", "boot"];
const CONFIG = { test_runner: { command: ["make", "test"] } };
/** A reverify request with the schema's defaults filled in. */
const REVERIFY = {
  workspace: WS,
  limit: 50,
  require_red: false,
  timeout_ms: 1000,
  concurrency: 1,
  include_unbuilt: false,
  keep_going: false,
} as never;

/**
 * A kernel workspace (runner `make test`) whose root is one leaf with the planner's `plan`.
 * `disk.listed` are the test files in the workspace and `disk.missing` the paths it lacks.
 * `edit(path)` changes that file's content, so it measures with another digest from then on.
 */
const kernelLeaf = async (
  plan: { readonly files: string[]; readonly test_command?: string[] },
  disk: { listed?: string[]; missing?: string[]; sideInputs?: string[] } = {},
) => {
  const ledgers = new Map<string, InventionLedger>();
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(CONFIG),
  };
  const missing = disk.missing ?? [];
  const edited = new Set<string>();
  const digest = (path: string) => (edited.has(path) ? "b" : "a").repeat(64);
  const measure: InventionBuildProbe["measure"] = async (_ws, paths) => {
    const absent = paths.find((path) => missing.includes(path));
    return absent === undefined
      ? ok(paths.map((path) => ({ path, sha256: digest(path), loc: 5 })))
      : err(
          new AnalysisInputError("submit_invention_build", {
            userMessage: `File "${absent}" does not exist in the workspace.`,
          }),
        );
  };
  const runTest = vi.fn(async () => ok(passRun));
  const listTests = vi.fn(async () => ok(disk.listed ?? []));
  const probe: InventionBuildProbe = {
    measure,
    runTest,
    listTests,
    listBootInputs: async () => ok(disk.sideInputs ?? []),
    imports: async () => ok(new Map<string, readonly string[]>()),
  };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  await startInWorkspace(context, { workspace: WS, name: "K", goal: "g" });
  await changeInWorkspace(context, scope, {
    kind: "record_knowledge",
    node_id: "1",
    knowledge: { what_it_is: "x", what_it_does: "y", sources },
  });
  const decided = await changeInWorkspace(context, scope, {
    kind: "decide",
    node_id: "1",
    decision: {
      kind: "buildable" as const,
      interface: "i",
      approach: "a",
      test_plan: "t",
      estimated_loc: 5,
      depends_on: [],
      ...plan,
    },
  });
  if (!decided.ok) throw decided.error;
  const build = () => ledgers.get(WS)?.nodes["1"]?.build;
  const edit = (path: string) => edited.add(path);
  return { context, build, runTest, listTests, edit };
};

/** A submission of the leaf's files as dispatch makes it: no test command, so IA resolves the tests. */
const submit = (
  files: readonly string[],
  testFiles: readonly string[] = [],
) => ({
  workspace: WS,
  node_id: "1",
  files: [...files],
  test_files: [...testFiles],
  edited_files: [],
  require_red: false,
  timeout_ms: 1000,
});
const paths = (files: readonly { readonly path: string }[] | undefined) =>
  files?.map((file) => file.path);
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("submitBuildInWorkspace of an arch leaf", () => {
  it("records discovered boot inputs without turning them into make goals", async () => {
    const frame = "tests/boot_serial.after-init.frame";
    const dialog = "tests/boot_serial.dialog";
    const files = [...SERIAL, "src/serial.c"];
    const host = "tests/test_serial.c";
    const { context, build, runTest } = await kernelLeaf(
      { files },
      {
        listed: [BOOT_TEST, "tests/boot_timer.c", host],
        sideInputs: [frame, dialog, "tests/boot_timer.qemu"],
      },
    );
    const result = await submitBuildInWorkspace(context, submit(files));
    if (!result.ok) throw result.error;
    expect(result.value.build?.passed).toBe(true);
    const command = ["sh", "-c", `make test ${host} && make boot TEST=serial`];
    expect(runTest).toHaveBeenCalledWith(WS, command, 1000, undefined);
    expect(build()?.test_command).toEqual(command);
    expect(paths(build()?.test_files)).toEqual([
      BOOT_TEST,
      host,
      BOOT_EXPECT,
      frame,
      dialog,
    ]);
    expect(paths(build()?.files)).toEqual(files);
  });

  it("records both files for the planner's boot command without listing tests", async () => {
    const { context, build, runTest, listTests } = await kernelLeaf({
      files: SERIAL,
      test_command: BOOT_SERIAL,
    });
    const result = await submitBuildInWorkspace(context, submit(SERIAL));
    if (!result.ok) throw result.error;
    expect(runTest).toHaveBeenCalledWith(WS, BOOT_SERIAL, 1000, undefined);
    expect(build()?.test_command).toEqual(BOOT_SERIAL);
    expect(paths(build()?.test_files)).toEqual([BOOT_TEST, BOOT_EXPECT]);
    expect(listTests).not.toHaveBeenCalled();
  });

  it("records planned boot files once and keeps them out of the leaf's lines", async () => {
    const plan = [...SERIAL, BOOT_EXPECT, BOOT_TEST];
    const { context, build } = await kernelLeaf(
      { files: plan },
      { listed: [BOOT_TEST] },
    );
    // As dispatch submits a leaf: the plan split into sources and tests.
    const parts = splitPlanned(plan);
    const planned = submit(parts.sources, parts.tests);
    const result = await submitBuildInWorkspace(context, planned);
    if (!result.ok) throw result.error;
    expect(paths(build()?.test_files)).toEqual([BOOT_EXPECT, BOOT_TEST]);
    expect(paths(build()?.files)).toEqual(SERIAL);
    expect(build()?.loc).toBe(10);
  });

  it("refuses the build when the expect file of a discovered boot test is missing", async () => {
    const { context, build, runTest } = await kernelLeaf(
      { files: SERIAL },
      { listed: [BOOT_TEST], missing: [BOOT_EXPECT] },
    );
    const result = await submitBuildInWorkspace(context, submit(SERIAL));
    expect(result.ok).toBe(false);
    expect(message(result)).toBe(
      `File "${BOOT_EXPECT}" does not exist in the workspace.`,
    );
    expect(runTest).not.toHaveBeenCalled();
    expect(build()).toBeNull();
  });

  it("refuses the build when a file of the planner's boot command is missing", async () => {
    const { context, build, runTest } = await kernelLeaf(
      { files: SERIAL, test_command: BOOT_SERIAL },
      { missing: [BOOT_TEST, BOOT_EXPECT] },
    );
    const result = await submitBuildInWorkspace(context, submit(SERIAL));
    expect(message(result)).toContain(BOOT_TEST);
    expect(runTest).not.toHaveBeenCalled();
    expect(build()).toBeNull();
  });
});

describe("submitBuildInWorkspace of the leaf of src/kmain.c", () => {
  const KMAIN = ["src/kmain.c"];

  it("boots the real kernel and records its expect file when no test exists", async () => {
    const { context, build, runTest } = await kernelLeaf({ files: KMAIN });
    const result = await submitBuildInWorkspace(context, submit(KMAIN));
    if (!result.ok) throw result.error;
    expect(runTest).toHaveBeenCalledWith(WS, BOOT_KERNEL, 1000, undefined);
    expect(build()?.test_command).toEqual(BOOT_KERNEL);
    expect(paths(build()?.test_files)).toEqual([KERNEL_EXPECT]);
  });

  it("refuses the build when the kernel's expect file is missing", async () => {
    const { context, build, runTest } = await kernelLeaf(
      { files: KMAIN },
      { missing: [KERNEL_EXPECT] },
    );
    const result = await submitBuildInWorkspace(context, submit(KMAIN));
    expect(message(result)).toBe(
      `File "${KERNEL_EXPECT}" does not exist in the workspace.`,
    );
    expect(runTest).not.toHaveBeenCalled();
    expect(build()).toBeNull();
  });
});

describe("reverifyInWorkspace of an arch leaf", () => {
  it("invalidates explicitly submitted boot commands on added, edited and removed side inputs", async () => {
    const args = "tests/boot_serial.qemu";
    const disk = { sideInputs: [args], missing: [] as string[] };
    const { context, build, runTest, edit } = await kernelLeaf(
      { files: SERIAL },
      disk,
    );
    const built = await submitBuildInWorkspace(context, {
      ...submit(SERIAL),
      test_command: BOOT_SERIAL,
    });
    if (!built.ok) throw built.error;
    expect(paths(build()?.test_files)).toEqual([BOOT_TEST, BOOT_EXPECT, args]);
    runTest.mockClear();
    const idle = await reverifyInWorkspace(context, REVERIFY);
    if (!idle.ok) throw idle.error;
    expect(idle.value.rebuilt).toEqual([]);
    expect(runTest).not.toHaveBeenCalled();
    const assertRebuild = async () => {
      const verified = await verifyInWorkspace(context, {
        workspace: WS,
      } as never);
      if (!verified.ok) throw verified.error;
      expect(verified.value.verification?.problems).toContain(
        "Node 1's files changed since its build",
      );
      const result = await reverifyInWorkspace(context, REVERIFY);
      if (!result.ok) throw result.error;
      expect(result.value.rebuilt).toEqual([{ node_id: "1", passed: true }]);
    };
    edit(args);
    await assertRebuild();
    const frame = "tests/boot_serial.terminal.frame";
    disk.sideInputs.push(frame);
    await assertRebuild();
    expect(paths(build()?.test_files)).toEqual([
      BOOT_TEST,
      BOOT_EXPECT,
      args,
      frame,
    ]);
    disk.sideInputs.pop();
    disk.missing.push(frame);
    await assertRebuild();
    expect(runTest).toHaveBeenCalledTimes(3);
    expect(runTest).toHaveBeenCalledWith(WS, BOOT_SERIAL, 1000, undefined);
    expect(paths(build()?.test_files)).toEqual([BOOT_TEST, BOOT_EXPECT, args]);
  });
});
