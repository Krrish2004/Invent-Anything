import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { KERNEL_EXPECT } from "../../domain/invention/inventionBootTestCommand.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
import { resolveTests } from "./InventionTestResolution.js";

const runner = { command: ["vitest", "run"] };
const node = (extra: Record<string, unknown>) => ({
  decision: {
    kind: "buildable",
    files: ["src/a.ts"],
    depends_on: [],
  },
  build: null,
  ...extra,
});
const ledger = (extra: Record<string, unknown> = {}) =>
  ({ nodes: { "1": node(extra) } }) as unknown as InventionLedger;

const setup = (
  config: InventionWorkspaceConfig,
  tests: readonly string[],
  imports = new Map<string, readonly string[]>(),
  ports = { config: true, list: true, imports: true },
) => {
  const importsFn = vi.fn(async () => ok(imports));
  const store = {
    read: async () => ok(null),
    write: async () => ok(null),
    ...(ports.config && { readConfig: async () => ok(config) }),
  } as InventionLedgerStore;
  const probe = {
    measure: async () => ok([]),
    runTest: async () => ok({}),
    ...(ports.list && { listTests: async () => ok(tests) }),
    ...(ports.imports && { imports: importsFn }),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, importsFn };
};

const message = (result: { ok: boolean; error?: unknown }): string => {
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  return (result.error as AnalysisInputError).userMessage ?? "";
};

describe("resolveTests", () => {
  it("finds colocated and importing tests and builds the command", async () => {
    const { context, importsFn } = setup(
      { test_runner: runner },
      ["src/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"],
      new Map([["tests/b.test.ts", ["src/a.ts"]]]),
    );
    const result = await resolveTests(
      context,
      ledger(),
      { workspace: "/w", node_id: "1" },
      "op",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        test_files: ["src/a.test.ts", "tests/b.test.ts"],
        test_command: ["vitest", "run", "src/a.test.ts", "tests/b.test.ts"],
      },
    });
    expect(importsFn).toHaveBeenCalledTimes(1);
  });

  it("prefers the build's files over the planned files", async () => {
    const built = { files: [{ path: "src/z.ts" }] };
    const { context } = setup({ test_runner: runner }, [
      "src/a.test.ts",
      "src/z.test.ts",
    ]);
    const result = await resolveTests(
      context,
      ledger({ build: built }),
      { workspace: "/w", node_id: "1" },
      "op",
    );
    expect(result.ok && result.value.test_files).toEqual(["src/z.test.ts"]);
  });

  it("refuses without runner config", async () => {
    const { context } = setup({}, ["src/a.test.ts"]);
    const result = await resolveTests(
      context,
      ledger(),
      { workspace: "/w", node_id: "1" },
      "op",
    );
    expect(message(result)).toContain("test_runner in .ia/config.json");
  });

  it("refuses when ports are missing", async () => {
    for (const ports of [
      { config: false, list: true, imports: true },
      { config: true, list: false, imports: true },
      { config: true, list: true, imports: false },
    ]) {
      const { context } = setup({ test_runner: runner }, [], undefined, ports);
      const result = await resolveTests(
        context,
        ledger(),
        { workspace: "/w", node_id: "1" },
        "op",
      );
      expect(message(result)).toContain("cannot resolve tests");
    }
  });

  it("falls back to the tests of the files importing a helper", async () => {
    const twoLeaves = {
      nodes: {
        "1.1": node({}),
        "1.2": {
          ...node({}),
          decision: {
            kind: "buildable",
            files: ["src/facade.ts"],
            depends_on: [],
          },
        },
      },
    } as unknown as InventionLedger;
    const importsFn = vi.fn(async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.includes("src/facade.test.ts")
          ? new Map([["src/facade.test.ts", ["src/facade.ts"]]])
          : new Map([["src/facade.ts", ["src/a.ts"]]]),
      ),
    );
    const { context } = setup({ test_runner: runner }, ["src/facade.test.ts"]);
    const probed = {
      ...context,
      probe: { ...context.probe, imports: importsFn },
    } as InventionServiceContext;
    const result = await resolveTests(
      probed,
      twoLeaves,
      { workspace: "/w", node_id: "1.1" },
      "op",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        test_files: ["src/facade.test.ts"],
        test_command: ["vitest", "run", "src/facade.test.ts"],
      },
    });
    expect(importsFn).toHaveBeenCalledTimes(2);
  });

  it("names the expected colocated test when none are found", async () => {
    const { context } = setup({ test_runner: runner }, ["src/other.test.ts"]);
    const result = await resolveTests(
      context,
      ledger(),
      { workspace: "/w", node_id: "1" },
      "op",
    );
    expect(message(result)).toContain("src/a.test.ts");
  });
});

it("uses the files given for the build over the recorded and planned ones", async () => {
  const { context } = setup({ test_runner: runner }, [
    "src/a.test.ts",
    "src/z.test.ts",
  ]);
  const result = await resolveTests(
    context,
    ledger(),
    { workspace: "/w", node_id: "1", files: ["src/z.ts"] },
    "op",
  );
  expect(result.ok && result.value.test_files).toEqual(["src/z.test.ts"]);
});

describe("resolveTests node test_command", () => {
  it("uses the node's own test_command with no runner config or tests", async () => {
    const own = ["qemu-system-x86_64", "-kernel", "k"];
    const { context, importsFn } = setup({}, [], undefined, {
      config: false,
      list: false,
      imports: false,
    });
    const base = node({});
    const withCommand = {
      nodes: {
        "1": {
          ...base,
          decision: { ...base.decision, test_command: own },
        },
      },
    } as unknown as InventionLedger;
    const result = await resolveTests(
      context,
      withCommand,
      { workspace: "/w", node_id: "1" },
      "op",
    );
    expect(result).toEqual({
      ok: true,
      value: { test_files: [], test_command: own },
    });
    expect(importsFn).not.toHaveBeenCalled();
  });

  it("uses a split's own test_command for its glue build", async () => {
    const { context } = setup({}, [], undefined, {
      config: false,
      list: false,
      imports: false,
    });
    const splitLedger = {
      nodes: {
        "1": {
          decision: {
            kind: "split",
            glue: "g",
            integration: "tests",
            test_command: ["boot-test"],
          },
          build: null,
        },
      },
    } as unknown as InventionLedger;
    const result = await resolveTests(
      context,
      splitLedger,
      { workspace: "/w", node_id: "1" },
      "op",
    );
    expect(result).toEqual({
      ok: true,
      value: { test_files: [], test_command: ["boot-test"] },
    });
  });

  it("still resolves from the runner for a node without test_command", async () => {
    const { context } = setup({ test_runner: runner }, ["src/a.test.ts"]);
    const result = await resolveTests(
      context,
      ledger(),
      { workspace: "/w", node_id: "1" },
      "op",
    );
    expect(result.ok && result.value.test_command).toEqual([
      "vitest",
      "run",
      "src/a.test.ts",
    ]);
  });
});

const make = { command: ["make", "test"] };
const BOOT_SERIAL = ["make", "boot", "TEST=serial"];
const SERIAL_PAIR = ["tests/boot_serial.c", "tests/boot_serial.expect"];
const noPorts = { config: false, list: false, imports: false };
/** A ledger whose only leaf plans `files`, with its own test command when one is given. */
const planned = (files: string[], test_command?: string[]) =>
  ledger({
    decision: {
      kind: "buildable",
      files,
      depends_on: [],
      ...(test_command !== undefined && { test_command }),
    },
  });
const resolve = (context: InventionServiceContext, plan: InventionLedger) =>
  resolveTests(context, plan, { workspace: "/w", node_id: "1" }, "op");

describe("resolveTests kernel boot tests", () => {
  it("resolves a driver and its host tool through their shared boot test", async () => {
    const { context } = setup({ test_runner: make }, ["tests/boot_serial.c"]);
    const plan = planned(["./drivers/serial.c", "tools/serial.c"]);
    expect(await resolve(context, plan)).toEqual({
      ok: true,
      value: { test_files: SERIAL_PAIR, test_command: BOOT_SERIAL },
    });
  });

  it("boots the discovered boot test of an arch leaf and lists both its files", async () => {
    const { context } = setup({ test_runner: make }, [
      "tests/boot_serial.c",
      "tests/boot_timer.c",
      "tests/test_fmt.c",
    ]);
    const plan = planned(["arch/serial.c", "arch/serial.h"]);
    expect(await resolve(context, plan)).toEqual({
      ok: true,
      value: { test_files: SERIAL_PAIR, test_command: BOOT_SERIAL },
    });
  });

  it("chains host and boot tests and keeps the expect file out of the command", async () => {
    const { context } = setup({ test_runner: make }, [
      "tests/test_serial.c",
      "tests/boot_serial.c",
    ]);
    const plan = planned(["arch/serial.c", "src/serial.c"]);
    expect(await resolve(context, plan)).toEqual({
      ok: true,
      value: {
        test_files: [
          "tests/boot_serial.c",
          "tests/test_serial.c",
          "tests/boot_serial.expect",
        ],
        test_command: [
          "sh",
          "-c",
          "make test tests/test_serial.c && make boot TEST=serial",
        ],
      },
    });
  });

  it("lists both files of the planner's make boot TEST=<name> without discovery", async () => {
    const { context, importsFn } = setup({}, [], undefined, noPorts);
    const plan = planned(["arch/serial.c"], BOOT_SERIAL);
    expect(await resolve(context, plan)).toEqual({
      ok: true,
      value: { test_files: SERIAL_PAIR, test_command: BOOT_SERIAL },
    });
    expect(importsFn).not.toHaveBeenCalled();
  });

  it("lists the kernel's expect file for the planner's plain make boot", async () => {
    const { context } = setup({}, [], undefined, noPorts);
    const boot = ["make", "boot"];
    const kernel = {
      ok: true,
      value: { test_files: [KERNEL_EXPECT], test_command: boot },
    };
    expect(await resolve(context, planned(["src/kmain.c"], boot))).toEqual(
      kernel,
    );
    const root = { kind: "split", glue: "g", test_command: boot };
    expect(await resolve(context, ledger({ decision: root }))).toEqual(kernel);
  });

  it("boots the real kernel for the leaf of src/kmain.c that has no test", async () => {
    const { context } = setup({ test_runner: make }, ["tests/test_fmt.c"]);
    expect(await resolve(context, planned(["src/kmain.c"]))).toEqual({
      ok: true,
      value: { test_files: [KERNEL_EXPECT], test_command: ["make", "boot"] },
    });
  });

  it("boots the real kernel after the host tests of the leaf of src/kmain.c", async () => {
    const { context } = setup({ test_runner: make }, ["tests/test_banner.c"]);
    const plan = planned(["src/kmain.c", "src/banner.c"]);
    expect(await resolve(context, plan)).toEqual({
      ok: true,
      value: {
        test_files: ["tests/test_banner.c", KERNEL_EXPECT],
        test_command: [
          "sh",
          "-c",
          "make test tests/test_banner.c && make boot",
        ],
      },
    });
  });

  it("still refuses a leaf without src/kmain.c that has no test", async () => {
    const { context } = setup({ test_runner: make }, ["tests/boot_timer.c"]);
    const result = await resolve(context, planned(["arch/serial.c"]));
    expect(message(result)).toContain("No tests found for node 1");
  });

  it("reads a planned path that starts with ./ as the plain path", async () => {
    const arch = setup({ test_runner: make }, ["tests/boot_serial.c"]);
    const serial = planned(["./arch/serial.c"]);
    expect(await resolve(arch.context, serial)).toEqual({
      ok: true,
      value: { test_files: SERIAL_PAIR, test_command: BOOT_SERIAL },
    });
    const none = setup({ test_runner: make }, []);
    const kmain = planned(["./src/kmain.c"]);
    expect(await resolve(none.context, kmain)).toEqual({
      ok: true,
      value: { test_files: [KERNEL_EXPECT], test_command: ["make", "boot"] },
    });
  });

  it("leaves a runner that is not make untouched", async () => {
    const kmain = planned(["src/kmain.c"]);
    const found = setup({ test_runner: runner }, ["src/kmain.test.ts"]);
    expect(await resolve(found.context, kmain)).toEqual({
      ok: true,
      value: {
        test_files: ["src/kmain.test.ts"],
        test_command: ["vitest", "run", "src/kmain.test.ts"],
      },
    });
    const none = setup({ test_runner: runner }, []);
    expect(message(await resolve(none.context, kmain))).toContain(
      "No tests found for node 1",
    );
  });
});
