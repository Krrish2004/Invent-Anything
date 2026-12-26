import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { haveKernel64Tools } from "../../fixtures/inventionKernel64Fixture.js";
import {
  GUARD_OFF,
  haveKernelTools,
  recordedBuild,
  SERIAL_LEAF_FILES,
} from "../../fixtures/inventionKernelFixture.js";
import { put, runArgs } from "../../fixtures/inventionV18Cli.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const SERIAL_SOURCES = ["arch/serial.c", "arch/serial.h"];
const SERIAL_TESTS = ["tests/boot_serial.c", "tests/boot_serial.expect"];
const KERNEL_EXPECT = "tests/boot_kernel.expect";

/** The real kernel: it prints through the serial module of the other leaf. */
const KMAIN_C = `#include "qemu_exit.h"
#include "serial.h"
void kmain(void) {
  serial_init();
  serial_puts("kernel *ok*\\n");
  qemu_exit(0);
}
`;

/** What the builder writes for each leaf, by node id: workspace path to text. */
const LEAF_FILES = {
  "1.1": SERIAL_LEAF_FILES,
  "1.2": { "src/kmain.c": KMAIN_C, [KERNEL_EXPECT]: "kernel #ok#\n" },
};

const KNOWLEDGE = {
  what_it_is: "A part of a kernel that boots under QEMU.",
  what_it_does: "Prints over COM1.",
  sources: [{ basis: "derived", reference: "the goal" }],
};

const leaf = (decision: Record<string, unknown>) => ({
  knowledge: KNOWLEDGE,
  decision: { kind: "buildable", estimated_loc: 25, ...decision },
});

/** The planner's answer for each node id: the root split, the serial leaf, then the kernel leaf. */
const ANSWERS = {
  "1": {
    knowledge: KNOWLEDGE,
    decision: {
      kind: "split",
      glue: "The kernel prints through the serial console.",
      integration: "tests",
      test_command: ["make", "test"],
      children: [
        { title: "Serial console", goal: "Write text to COM1." },
        { title: "Kernel main", goal: "Print one line and leave QEMU." },
      ],
    },
  },
  "1.1": leaf({
    interface: "serial_init, serial_putc and serial_puts",
    approach: "Wait for the line status port of COM1, then write the byte.",
    test_plan: "A boot test prints one line over COM1.",
    files: [...SERIAL_SOURCES, ...SERIAL_TESTS],
    depends_on: [],
    test_command: ["make", "boot", "TEST=serial"],
  }),
  "1.2": leaf({
    interface: "kmain",
    approach: "Start the serial console, print one line, leave with status 0.",
    test_plan: "The real kernel boots and prints its line.",
    files: ["src/kmain.c", KERNEL_EXPECT],
    depends_on: ["1.1"],
    test_command: ["make", "boot"],
  }),
};

/**
 * A node script that reads the node id from the heading of the brief it is given (its last argument)
 * and hands the entry of that node to `use`; with no entry it fails. IA runs it in the workspace.
 */
const scriptOf = (heading: string, table: object, use: string): string =>
  `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const table = ${JSON.stringify(table)};
const brief = readFileSync(process.argv.at(-1), "utf8");
const id = /^# ${heading} ([\\d.]+):/mu.exec(brief)?.[1];
const entry = table[id];
if (entry === undefined) {
  console.error("nothing for node " + id);
  process.exit(2);
}
${use}
`;

const PRINT_ANSWER = "process.stdout.write(JSON.stringify(entry));";
const WRITE_FILES = `for (const [path, text] of Object.entries(entry)) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}`;

/** The planner prints its answer for the node; the builder writes the files of its leaf. */
const PLANNER = scriptOf("Plan node", ANSWERS, PRINT_ANSWER);
const BUILDER = scriptOf("Node", LEAF_FILES, WRITE_FILES);

/** An empty workspace whose config names the two scripts, which are kept in a folder of their own. */
const scriptedWorkspace = async (): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-v19-kernel-invent-");
  const tools = await createTestTempDirectory("rea-v19-kernel-tools-");
  const run = { timeout_ms: 60_000, attempts: 1 };
  const commandOf = async (name: string, source: string) => {
    await writeFile(join(tools, name), source);
    return [process.execPath, join(tools, name)];
  };
  const config = {
    planner: { command: await commandOf("planner.mjs", PLANNER), ...run },
    builder: { command: await commandOf("builder.mjs", BUILDER), ...run },
  };
  await put(workspace, ".ia/config.json", JSON.stringify(config));
  return workspace;
};

describe.skipIf(!haveKernelTools)(
  "ia invent --runner kernel (skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH)",
  () => {
    it("plans, builds and boots a kernel of two leaves, then passes the whole suite", async () => {
      const workspace = await scriptedWorkspace();
      const { exitCode, json } = await runArgs(
        [
          "invent",
          "tiny",
          "--goal",
          "Boot, print one line over COM1 and leave QEMU.",
          "--workspace",
          workspace,
          "--runner",
          "kernel",
        ],
        GUARD_OFF,
      );
      expect(exitCode, JSON.stringify(json)).toBe(0);
      expect(json).toMatchObject({
        phase: "complete",
        verification: { ok: true },
        whole_suite: { passed: true },
        limitations: [],
        planned: [
          { node_id: "1", decided: "split" },
          { node_id: "1.1", decided: "buildable" },
          { node_id: "1.2", decided: "buildable" },
        ],
        dispatched: [
          { node_id: "1.1", passed: true },
          { node_id: "1.2", passed: true },
          { node_id: "1", passed: true, glue: true },
        ],
      });
      // With no test named, make test boots every boot test and then the real kernel.
      expect(json.whole_suite.output_tail).toContain("== boot serial");
      expect(json.whole_suite.output_tail).toContain("== boot kernel");
      expect(await recordedBuild(workspace, "1.1")).toEqual({
        passed: true,
        files: SERIAL_SOURCES,
        test_files: SERIAL_TESTS,
        test_command: ["make", "boot", "TEST=serial"],
      });
      expect(await recordedBuild(workspace, "1.2")).toEqual({
        passed: true,
        files: ["src/kmain.c"],
        test_files: [KERNEL_EXPECT],
        test_command: ["make", "boot"],
      });
    }, 300_000);
  },
);

it.skipIf(!haveKernel64Tools)(
  "completes ia invent with the kernel64 runner and passes the whole suite",
  async () => {
    const workspace = await scriptedWorkspace();
    const { exitCode, json } = await runArgs(
      [
        "invent",
        "tiny",
        "--goal",
        "Boot, print one line over COM1 and leave QEMU.",
        "--workspace",
        workspace,
        "--runner",
        "kernel64",
      ],
      GUARD_OFF,
    );
    expect(exitCode, JSON.stringify(json)).toBe(0);
    expect(json).toMatchObject({
      phase: "complete",
      whole_suite: { passed: true },
    });
    const makefile = await readFile(join(workspace, "Makefile"), "utf8");
    expect(makefile.split("\n")[0]).toContain("--runner kernel64");
    expect(makefile).toContain("\nKARCH = x86_64\n");
  },
  300_000,
);
