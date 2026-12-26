import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  GUARD_OFF,
  haveKernelTools,
  kernelWorkspaceWith,
  recordedBuild,
  SERIAL_LEAF_FILES,
} from "../../fixtures/inventionKernelFixture.js";
import {
  buildable,
  cli,
  decide,
  know,
  run,
} from "../../fixtures/inventionV18Cli.js";

const SOURCES = ["arch/serial.c", "arch/serial.h"];
const BOOT_TEST = "tests/boot_serial.c";
const EXPECT = "tests/boot_serial.expect";

/**
 * A kernel workspace whose invention is one leaf, the root: it plans the serial module and gives no
 * test command, so IA has to find the boot test itself. The module and its boot test are written.
 */
const serialLeaf = async (): Promise<string> => {
  const workspace = await kernelWorkspaceWith(SERIAL_LEAF_FILES);
  await cli("start-invention", {
    workspace,
    name: "serial",
    goal: "write text to COM1",
  });
  await cli("configure-invention", {
    workspace,
    test_runner: { command: ["make", "test"] },
    apply: true,
  });
  await know(workspace, "1");
  await decide(
    workspace,
    "1",
    buildable(SOURCES, {
      interface: "serial_init, serial_putc and serial_puts",
      approach: "wait for the line status port of COM1, then write the byte",
      test_plan: "a boot test prints one line over COM1",
      estimated_loc: 20,
    }),
  );
  return workspace;
};

/** Submit the leaf's two sources and nothing else: no test file and no test command. */
const submit = (workspace: string) =>
  run(
    "submit-invention-build",
    { workspace, node_id: "1", files: SOURCES },
    GUARD_OFF,
  );

const reverify = (workspace: string) =>
  cli("reverify-invention", { workspace }, GUARD_OFF);

describe.skipIf(!haveKernelTools)(
  "an arch leaf through IA (skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH)",
  () => {
    it("records make boot TEST=serial and both boot test files, and the build passes in QEMU", async () => {
      const workspace = await serialLeaf();
      const { exitCode, json } = await submit(workspace);
      expect(exitCode, JSON.stringify(json)).toBe(0);
      expect(json.build?.passed, JSON.stringify(json.build)).toBe(true);
      expect(await recordedBuild(workspace, "1")).toEqual({
        passed: true,
        files: SOURCES,
        test_files: [BOOT_TEST, EXPECT],
        test_command: ["make", "boot", "TEST=serial"],
      });
    }, 180_000);

    it("rebuilds the leaf on reverify once its expect file is edited, and not before", async () => {
      const workspace = await serialLeaf();
      const built = await submit(workspace);
      expect(built.json.build?.passed, JSON.stringify(built.json)).toBe(true);
      const unchanged = await reverify(workspace);
      expect(unchanged.rebuilt).toEqual([]);
      // Another line that the serial output still holds: the leaf is stale, and its rebuild passes.
      await writeFile(join(workspace, EXPECT), "#up#\n");
      const edited = await reverify(workspace);
      expect(edited.rebuilt).toEqual([{ node_id: "1", passed: true }]);
    }, 240_000);

    it("refuses a submit while the expect file is missing, and names the file", async () => {
      const workspace = await serialLeaf();
      await rm(join(workspace, EXPECT));
      const { exitCode, json } = await submit(workspace);
      expect(exitCode).not.toBe(0);
      const refusal = JSON.stringify(json);
      expect(refusal).toContain(EXPECT);
      expect(refusal).toContain("does not exist in the workspace");
      expect(await recordedBuild(workspace, "1")).toBeNull();
    }, 180_000);
  },
);
