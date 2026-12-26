import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { generateMutants } from "../../../src/domain/invention/inventionMutants.js";
import {
  discoverTests,
  runnerCommand,
} from "../../../src/domain/invention/inventionTestDiscovery.js";
import { runMutationCheck } from "../../../src/invention/InventionMutationCheck.js";
import {
  COM1_SOURCE,
  haveKernelTools,
  kernelWorkspaceWith,
  make,
  SERIAL_LEAF_FILES,
  setBootTimeout,
} from "../../fixtures/inventionKernelFixture.js";

const TITLE =
  "skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH";

describe.skipIf(!haveKernelTools)(`IA boot tests (${TITLE})`, () => {
  const resolved = (files: readonly string[]) => {
    const tests = discoverTests(
      files,
      ["tests/boot_serial.c"],
      new Map<string, string[]>(),
    );
    return {
      tests,
      command: runnerCommand({ command: ["make", "test"] }, tests),
    };
  };

  it("resolves the arch leaf's boot test and its command passes in QEMU", async () => {
    const workspace = await kernelWorkspaceWith(SERIAL_LEAF_FILES);
    const { tests, command } = resolved(["arch/serial.c"]);
    expect(tests).toEqual(["tests/boot_serial.c"]);
    expect(command).toEqual(["make", "boot", "TEST=serial"]);
    const [program, ...args] = command;
    const run = spawnSync(program!, args, {
      cwd: workspace,
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(0);
  }, 60_000);

  it("kills a mutant of the arch leaf through its boot test", async () => {
    const workspace = await kernelWorkspaceWith(SERIAL_LEAF_FILES);
    const { command } = resolved(["arch/serial.c"]);
    const report = await runMutationCheck(
      workspace,
      ["arch/serial.c"],
      command,
      {
        timeoutMs: 30_000,
        maxMutants: 2,
      },
    );
    if (!report.ok) throw report.error;
    expect(report.value.mutants).toBeGreaterThan(0);
    expect(report.value.survivors).toEqual([]);
  }, 120_000);
});

const COUNT_FILE = "arch/count.c";
const COUNT_COMMAND = ["make", "boot", "TEST=count"];
/** More than the file has, so every mutant of it runs. */
const MAX_MUTANTS = 16;
/** IA's time limit for one mutant run when it is generous, and when it is the first to end a run. */
const GENEROUS_LIMIT_MS = 120_000;
const SHORT_LIMIT_MS = 4_000;
/** The scaffold's own limit for one QEMU run, in seconds. */
const MAKEFILE_LIMIT_S = 20;

const COUNT_H = `#ifndef COUNT_H
#define COUNT_H
unsigned count_up(unsigned from, unsigned to);
#endif
`;

/**
 * Counts the steps from `from` up to `to`. The first mutant of this file makes `next` add 1 + 1:
 * from 0 it steps over 3, the loop never ends and nothing is printed, so its boot test never exits.
 */
const COUNT_C = `#include "count.h"

static unsigned next(unsigned n) {
  return n + 1;
}

unsigned count_up(unsigned from, unsigned to) {
  unsigned steps = 0;
  while (from != to) {
    from = next(from);
    steps += 1;
  }
  return steps;
}
`;

/** COUNT_C as its first mutant leaves it. */
const HUNG_C = COUNT_C.replace("return n + 1;", "return n + 1 + 1;");

const BOOT_COUNT_C = `${COM1_SOURCE}#include "count.h"
void kmain(void) {
  serial_init();
  putc_com1((char)('0' + count_up(0, 3)));
  puts_com1(" steps\\n");
  qemu_exit(0);
}
`;

describe.skipIf(!haveKernelTools)(
  `IA boot tests: a mutant that never exits (${TITLE})`,
  () => {
    const countWorkspace = async (bootTimeout: number) => {
      const workspace = await kernelWorkspaceWith({
        [COUNT_FILE]: COUNT_C,
        "arch/count.h": COUNT_H,
        "tests/boot_count.c": BOOT_COUNT_C,
        "tests/boot_count.expect": "3 steps\n",
      });
      await setBootTimeout(workspace, bootTimeout);
      return workspace;
    };

    const sourceOf = (workspace: string) =>
      readFile(join(workspace, COUNT_FILE), "utf8");

    it("kills a mutant that never exits through the Makefile's time limit, well before IA's own", async () => {
      const workspace = await countWorkspace(3);
      const passing = make(workspace, "boot", "TEST=count");
      expect(passing.status, passing.stderr).toBe(0);
      // The variant that never exits is one of the mutants, and make boot stops it at its limit.
      const mutants = generateMutants(COUNT_C, MAX_MUTANTS, COUNT_FILE);
      expect(mutants.map((mutant) => mutant.text)).toContain(HUNG_C);
      await writeFile(join(workspace, COUNT_FILE), HUNG_C);
      const hung = make(workspace, "boot", "TEST=count");
      expect(hung.status).not.toBe(0);
      expect(hung.stderr).toMatch(/QEMU exit status (?:124|137) \(/u);
      await writeFile(join(workspace, COUNT_FILE), COUNT_C);
      const started = performance.now();
      const report = await runMutationCheck(
        workspace,
        [COUNT_FILE],
        COUNT_COMMAND,
        { timeoutMs: GENEROUS_LIMIT_MS, maxMutants: MAX_MUTANTS },
      );
      const elapsed = performance.now() - started;
      if (!report.ok) throw report.error;
      expect(report.value.mutants).toBe(mutants.length);
      expect(report.value.killed).toBe(mutants.length);
      expect(report.value.survivors).toEqual([]);
      // All the runs together took less than IA allows one of them.
      expect(elapsed).toBeLessThan(GENEROUS_LIMIT_MS);
      expect(await sourceOf(workspace)).toBe(COUNT_C);
    }, 300_000);

    it("counts a mutant that IA's own time limit stops as killed", async () => {
      const workspace = await countWorkspace(MAKEFILE_LIMIT_S);
      const only = generateMutants(COUNT_C, 1, COUNT_FILE);
      expect(only.map((mutant) => mutant.text)).toEqual([HUNG_C]);
      const started = performance.now();
      const report = await runMutationCheck(
        workspace,
        [COUNT_FILE],
        COUNT_COMMAND,
        { timeoutMs: SHORT_LIMIT_MS, maxMutants: 1 },
      );
      const elapsed = performance.now() - started;
      if (!report.ok) throw report.error;
      expect(report.value).toEqual({ mutants: 1, killed: 1, survivors: [] });
      // The run reached IA's limit, and ended before the Makefile's own limit could end it.
      expect(elapsed).toBeGreaterThanOrEqual(SHORT_LIMIT_MS);
      expect(elapsed).toBeLessThan(MAKEFILE_LIMIT_S * 1000);
      expect(await sourceOf(workspace)).toBe(COUNT_C);
    }, 120_000);
  },
);
