import { spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_BOOT_RULES } from "./InventionKernelScaffoldBoot.js";
import { KERNEL_BUILD_RULES } from "./InventionKernelScaffoldBuild.js";
import {
  KERNEL_VARIANT,
  kernelVariantBlock,
} from "./InventionKernelScaffoldVariant.js";

const RULES = KERNEL_BOOT_RULES;
const SET_ITSELF =
  "is set by the boot run itself: remove it, and its value if it has one";
const NO_FRAME_FILE = "was requested, but no frame file gives its expectation";

/**
 * Stands in for cc and ld: it notes its arguments and writes the word built to the file named after
 * -o. A host tool (tools/<name>.c) is a sh script in these tests: its "binary" is the script itself,
 * made executable, and a tool whose text has the line `not C` does not compile.
 */
const BUILD = [
  "printf '%s\\n' \"$*\" >>calls.log",
  "out=; tool=",
  "while [ $# -gt 0 ]; do",
  '  case "$1" in',
  "    -o) out=$2 ;;",
  "    tools/*.c) tool=$1 ;;",
  "  esac",
  "  shift",
  "done",
  '[ -n "$tool" ] || { echo built >"$out"; exit 0; }',
  "grep -q '^not C$' \"$tool\" && { echo 'stand-in: not C' >&2; exit 1; }",
  'cp "$tool" "$out" && chmod +x "$out"',
  "",
].join("\n");
/**
 * Stands in for QEMU: it notes that it ran and its arguments, one per line, copies serial.in to
 * the file of the serial port and exits with the status in status.in.
 */
const MACHINE = [
  "echo qemu >>calls.log",
  "printf '%s\\n' \"$@\" >qemu.args",
  "while [ $# -gt 1 ]; do",
  '  [ "$1" != -serial ] || cp serial.in "$(echo "$2" | cut -d: -f2)"',
  "  shift",
  "done",
  'exit "$(cat status.in)"',
  "",
].join("\n");
const STAND_INS = [
  "CC=sh ./build.sh",
  "LD=sh ./build.sh",
  "QEMU=sh ./machine.sh -display none",
];

const MAKE_PROBE =
  "make --version 2>/dev/null | grep -q 'GNU Make' && command -v awk && command -v timeout";
/** True when the recipes can run with the stand-ins: they then need no compiler and no QEMU. */
const haveMake =
  spawnSync("sh", ["-c", MAKE_PROBE], { stdio: "ignore" }).status === 0;

const boot = (cwd: string, ...args: string[]) =>
  spawnSync("make", ["boot", ...STAND_INS, ...args], { cwd, encoding: "utf8" });

/** A folder with the kernel rules as its Makefile, the stand-ins, and a real kernel that passes; `files` are added or replace them. */
const workspaceOf = async (
  files: Readonly<Record<string, string>> = {},
): Promise<string> => {
  const dir = await createTestTempDirectory("rea-kernel-boot-");
  const all: Readonly<Record<string, string>> = {
    Makefile: `${kernelVariantBlock(KERNEL_VARIANT)}${KERNEL_BUILD_RULES}${RULES}`,
    "build.sh": BUILD,
    "machine.sh": MACHINE,
    "arch/boot.S": "",
    "src/kmain.c": "",
    "tests/boot_kernel.expect": "kernel ok\n",
    "serial.in": "kernel ok\n",
    "status.in": "1\n",
    ...files,
  };
  for (const [path, body] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  }
  return dir;
};

const read = (dir: string, path: string): Promise<string> =>
  readFile(join(dir, path), "utf8");

describe.skipIf(!haveMake)(
  "kernel boot rules run by make with stand-in tools (skipped without GNU make, awk and timeout on PATH)",
  () => {
    it("gives QEMU its fixed arguments, then the words of the .qemu file in file order, and prints nothing", async () => {
      const dir = await workspaceOf();
      const plain = boot(dir);
      expect(plain.stdout + plain.stderr).toBe("");
      expect(plain.status).toBe(0);
      const fixed = (await read(dir, "qemu.args")).split("\n");
      expect(fixed.slice(0, 3)).toEqual(["-display", "none", "-kernel"]);
      expect(fixed[3]).toMatch(/^build\/run\.\w+\/kernel\.elf$/u);
      expect(fixed[4]).toBe("-serial");
      expect(fixed[5]).toMatch(/^file:build\/run\.\w+\/serial\.txt$/u);
      expect(fixed.slice(6)).toEqual([""]);
      const value = "a  b $HOME * 'c' \\n";
      await writeFile(
        join(dir, "tests/boot_kernel.qemu"),
        `# a GPU\r\n\r\n-device\r\n  virtio-gpu-pci\r\n-append\n${value}\n`,
      );
      const booted = boot(dir);
      expect(booted.stdout + booted.stderr).toBe("");
      expect(booted.status).toBe(0);
      const words = (await read(dir, "qemu.args")).split("\n");
      expect(words.slice(6)).toEqual([
        "-device",
        "virtio-gpu-pci",
        "-append",
        value,
        "",
      ]);
      expect(await readdir(join(dir, "build"))).toEqual([]);
    });

    it("refuses a .qemu file of a boot test before anything is built", async () => {
      const dir = await workspaceOf({
        "tests/boot_dev.c": "",
        "tests/boot_dev.expect": "kernel ok\n",
        "tests/boot_dev.qemu": "-m\n64\n-serial\nfile:x\n--display\n",
      });
      const refused = boot(dir, "TEST=dev");
      expect(refused.status).not.toBe(0);
      expect(refused.stdout).toBe("");
      const first = `tests/boot_dev.qemu: line 3: -serial ${SET_ITSELF}`;
      const second = `tests/boot_dev.qemu: line 5: --display ${SET_ITSELF}`;
      expect(refused.stderr.split("\n").slice(0, 3)).toEqual([
        first,
        second,
        `FAIL boot dev: ${first}`,
      ]);
      expect(await readdir(dir)).not.toContain("calls.log");
    });

    it("says that the .qemu file could not be checked when its reader fails without a refusal", async () => {
      const dir = await workspaceOf({ "tests/boot_kernel.qemu": "-m\n64\n" });
      const failed = boot(dir, "QEMU_ARGS=false");
      expect(failed.status).not.toBe(0);
      expect(failed.stderr.split("\n")[0]).toBe(
        "FAIL boot kernel: tests/boot_kernel.qemu could not be checked",
      );
      expect(await readdir(dir)).not.toContain("calls.log");
    });

    it("fails a run whose serial output asks for a frame, whatever its exit status", async () => {
      const dir = await workspaceOf({
        "tests/boot_pixels.c": "",
        "tests/boot_pixels.expect": "kernel ok\n",
        "serial.in": "FRAME shot\r\nkernel ok\n",
      });
      for (const status of ["1\n", "3\n", "124\n"]) {
        await writeFile(join(dir, "status.in"), status);
        const failed = boot(dir, "TEST=pixels");
        expect(failed.status, status).not.toBe(0);
        expect(failed.stderr, status).toContain(
          `kernel ok\nFAIL boot pixels: frame shot ${NO_FRAME_FILE} (tests/boot_pixels.frame, or tests/boot_pixels.<frame>.frame for another frame)\n`,
        );
        expect(failed.stderr, status).not.toContain("QEMU exit status");
      }
    });

    it("builds the host tool after the kernel, runs it before QEMU and keeps it under build/tools", async () => {
      const dir = await workspaceOf({
        "tools/kernel.c":
          "#!/bin/sh\necho 'tool ran' >>calls.log\necho image >build/kernel.img\n",
      });
      const booted = boot(dir);
      expect(booted.stdout + booted.stderr).toBe("");
      expect(booted.status).toBe(0);
      const calls = (await read(dir, "calls.log")).split("\n");
      expect(calls).toHaveLength(7);
      expect(calls[3]).toMatch(/tools\/kernel\.c -o build\/run\.\w+\/tool$/u);
      expect(calls.slice(4)).toEqual(["tool ran", "qemu", ""]);
      expect(await read(dir, "build/kernel.img")).toBe("image\n");
      expect(await readdir(join(dir, "build/tools"))).toEqual(["kernel"]);
    });

    it("fails the boot test when its tool does not compile or ends with a status other than 0", async () => {
      const dir = await workspaceOf({
        "tools/kernel.c": "#!/bin/sh\necho 'tool says no'\nexit 3\n",
      });
      const failed = boot(dir);
      expect(failed.status).not.toBe(0);
      expect(failed.stdout).toBe("");
      expect(failed.stderr.split("\n").slice(0, 2)).toEqual([
        "tool says no",
        "FAIL boot kernel: build/tools/kernel ended with status 3",
      ]);
      await writeFile(join(dir, "tools/kernel.c"), "not C\n");
      const broken = boot(dir);
      expect(broken.status).not.toBe(0);
      expect(broken.stderr.split("\n").slice(0, 2)).toEqual([
        "stand-in: not C",
        "FAIL boot kernel: tools/kernel.c does not compile",
      ]);
      expect(await read(dir, "calls.log")).not.toContain("qemu\n");
    });

    it("ends a host tool at the time limit and reports status 124", async () => {
      const dir = await workspaceOf({
        "tools/kernel.c": "#!/bin/sh\nexec sleep 30\n",
      });
      const failed = boot(dir, "BOOT_TIMEOUT=1");
      expect(failed.status).not.toBe(0);
      expect(failed.stderr.split("\n")[0]).toBe(
        "FAIL boot kernel: build/tools/kernel ended with status 124",
      );
      expect(await read(dir, "calls.log")).not.toContain("qemu\n");
    });
  },
);
