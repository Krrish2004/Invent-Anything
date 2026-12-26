import { existsSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  EXIT_OK,
  haveKernelTools,
  kernelWorkspace,
  kernelWorkspaceWith,
  kmainSource,
  make,
  recipeErrorLines,
} from "../../fixtures/inventionKernelFixture.js";

const KERNEL_OK = kmainSource("kernel ok", EXIT_OK);
const KERNEL_EXPECT = "tests/boot_kernel.expect";

/** The file a started QEMU stand-in leaves in the workspace. */
const STARTED = "qemu-started";
/** A make argument that puts a stand-in in QEMU's place: once started, it leaves STARTED and exits 0. */
const STAND_IN = `QEMU=sh -c ':>${STARTED}' qemu`;

const ELF_MAGIC = "\u007fELF";

/** The first four bytes of a workspace file, one character each. */
const magicOf = async (workspace: string, path: string): Promise<string> =>
  (await readFile(join(workspace, path))).subarray(0, 4).toString("latin1");

/** After the line `noise 000`: 99 more lines, up to `noise 099`, then the end of the run with a failure code. */
const NOISE_TO_99 = `  for (int i = 1; i < 100; i++) {
    puts_com1("noise 0");
    putc_com1((char)('0' + i / 10));
    putc_com1((char)('0' + i % 10));
    putc_com1('\\n');
  }
  qemu_exit(1);
`;
const NOISY_KMAIN = kmainSource("noise 000", NOISE_TO_99);
/** The hundred serial lines NOISY_KMAIN prints. */
const NOISE = Array.from(
  { length: 100 },
  (_, index) => `noise ${String(index).padStart(3, "0")}`,
);
const FAIL_LINE = /^FAIL boot kernel: QEMU exit status 3 \(/u;

describe.skipIf(!haveKernelTools)(
  "kernel workspace targets a boot harness relies on (skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH)",
  () => {
    it("builds an image with make kernel, with no expect file and without starting QEMU", async () => {
      const workspace = await kernelWorkspaceWith({
        "src/kmain.c": KERNEL_OK,
        [KERNEL_EXPECT]: "kernel ok\n",
        "tests/boot_smoke.c": kmainSource("smoke", EXIT_OK),
      });
      // A boot starts the stand-in: the variable is the one that would start QEMU.
      const booted = make(workspace, "boot", STAND_IN);
      expect(booted.status).not.toBe(0);
      expect(existsSync(join(workspace, STARTED))).toBe(true);
      await rm(join(workspace, STARTED));
      await rm(join(workspace, KERNEL_EXPECT));
      const plain = make(workspace, "kernel", STAND_IN);
      expect(plain.status, plain.stderr).toBe(0);
      expect(plain.stdout + plain.stderr).toBe("");
      expect(await readdir(join(workspace, "build"))).toEqual(["kernel.elf"]);
      expect(await magicOf(workspace, "build/kernel.elf")).toBe(ELF_MAGIC);
      const named = make(
        workspace,
        "kernel",
        "TEST=smoke",
        "KERNEL=out/k.elf",
        STAND_IN,
      );
      expect(named.status, named.stderr).toBe(0);
      expect(named.stdout + named.stderr).toBe("");
      expect(await readdir(join(workspace, "out"))).toEqual(["k.elf"]);
      expect(await magicOf(workspace, "out/k.elf")).toBe(ELF_MAGIC);
      // No scratch folder and no second image are left in build/, and QEMU was never started.
      expect(await readdir(join(workspace, "build"))).toEqual(["kernel.elf"]);
      expect(existsSync(join(workspace, STARTED))).toBe(false);
    }, 120_000);

    it("prints the QEMU program and then one argument on each line with make qemu-args", async () => {
      const workspace = await kernelWorkspaceWith({});
      const printed = make(workspace, "qemu-args");
      expect(printed.status, printed.stderr).toBe(0);
      expect(printed.stderr).toBe("");
      expect(printed.stdout.endsWith("\n")).toBe(true);
      const lines = printed.stdout.trimEnd().split("\n");
      expect(lines[0]).toBe("qemu-system-i386");
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) expect(line).toMatch(/^\S+$/u);
      // What every boot counts on: no display, no reboot, and the port a kernel leaves through.
      expect(lines.slice(1, 6)).toEqual([
        "-display",
        "none",
        "-no-reboot",
        "-device",
        "isa-debug-exit,iobase=0xf4,iosize=0x04",
      ]);
    });

    it("shows at most the last 30 of 100 serial lines of a failed run, and ends with the FAIL line", async () => {
      const workspace = await kernelWorkspace(NOISY_KMAIN, "noise 099\n");
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      const lines = recipeErrorLines(booted.stderr);
      const shown = lines.filter((line) => line.startsWith("noise "));
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.length).toBeLessThanOrEqual(30);
      expect(shown).toEqual(NOISE.slice(-shown.length));
      expect(lines).toContain("serial output (last 30 lines):");
      expect(lines.at(-1)).toMatch(FAIL_LINE);
    }, 60_000);
  },
);
