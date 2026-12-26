import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  BLOB_TEXT,
  BLOB_TOOL,
  CMDLINE_KMAIN,
  ECHO_DRIVER,
  FAILING_TOOL,
  MEMORY_KMAIN,
  MODULE_KMAIN,
  put,
  recipeLines,
} from "../../fixtures/inventionKernelDeviceFixture.js";
import {
  EXIT_OK,
  haveKernelTools,
  kernelWorkspace,
  kmainSource,
  make,
  writeBootTest,
} from "../../fixtures/inventionKernelFixture.js";

const KERNEL_OK = kmainSource("kernel ok", EXIT_OK);
/** A kmain file that does not compile: a run that reaches the kernel build fails on it. */
const BROKEN_C = "int broken( {\n";
const SET_ITSELF =
  "is set by the boot run itself: remove it, and its value if it has one";

/** A .qemu text and the refusal of its first refused line, as `line N: reason`. */
const REFUSALS: readonly (readonly [string, string])[] = [
  ["# devices\n\n-serial\nfile:x.txt\n", `line 3: -serial ${SET_ITSELF}`],
  ["--display\ngtk\n", `line 1: --display ${SET_ITSELF}`],
  [
    "-m 64\n",
    "line 1: one argument per line: put what follows -m on the next line, unquoted",
  ],
  [
    "-chardev\nmon:stdio\n",
    'line 2: "mon:stdio" uses stdio, which the boot run keeps for the serial port',
  ],
];

const TITLE =
  "skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH";

describe.skipIf(!haveKernelTools)(
  `kernel workspace devices: the QEMU arguments of a boot test (${TITLE})`,
  () => {
    it("passes the arguments of tests/boot_<name>.qemu to QEMU, after the fixed ones", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "mem", {
        main: MEMORY_KMAIN,
        expect: "small memory\n",
      });
      const text = "# less than the fixed 128M\r\n\r\n-m\r\n64M\r\n";
      await put(workspace, "tests/boot_mem.qemu", text);
      const booted = make(workspace, "boot", "TEST=mem");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 60_000);

    it("passes a value line as one argument and keeps its inner spaces", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "words", {
        main: CMDLINE_KMAIN,
        expect: "alpha beta=2\n",
      });
      await put(workspace, "tests/boot_words.qemu", "-append\nalpha beta=2\n");
      const booted = make(workspace, "boot", "TEST=words");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 60_000);

    it("refuses a line before anything is built, naming the file and the line, and ends with the FAIL line", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "dev", { main: BROKEN_C, expect: "x\n" });
      for (const [text, refusal] of REFUSALS) {
        await put(workspace, "tests/boot_dev.qemu", text);
        const booted = make(workspace, "boot", "TEST=dev");
        expect(booted.status, text).not.toBe(0);
        expect(booted.stdout, text).toBe("");
        expect(recipeLines(booted.stderr), text).toEqual([
          `tests/boot_dev.qemu: ${refusal}`,
          `FAIL boot dev: tests/boot_dev.qemu: ${refusal}`,
        ]);
      }
      await put(workspace, "tests/boot_dev.qemu", "-m\n64M\n");
      const built = make(workspace, "boot", "TEST=dev");
      expect(recipeLines(built.stderr).at(-1)).toBe(
        "FAIL boot dev: tests/boot_dev.c does not compile",
      );
    }, 60_000);

    it("reads tests/boot_kernel.qemu for the real kernel", async () => {
      const workspace = await kernelWorkspace(MEMORY_KMAIN, "small memory\n");
      const plain = make(workspace, "boot");
      expect(plain.status).not.toBe(0);
      expect(plain.stderr).toContain("\nlarge memory\n");
      expect(recipeLines(plain.stderr).at(-1)).toBe(
        "FAIL boot kernel: missing line: small memory",
      );
      await put(workspace, "tests/boot_kernel.qemu", "-m\n64M\n");
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 120_000);
  },
);

describe.skipIf(!haveKernelTools)(
  `kernel workspace devices: frame requests, drivers and host tools (${TITLE})`,
  () => {
    it("fails a boot test that asks for a frame, though it exits well and prints every expected line", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "pixels", {
        main: kmainSource("FRAME shot\\npixels done", EXIT_OK),
        expect: "pixels done\n",
      });
      const booted = make(workspace, "boot", "TEST=pixels");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("\nFRAME shot\npixels done\n");
      expect(recipeLines(booted.stderr).at(-1)).toBe(
        "FAIL boot pixels: frame shot was requested, but no frame file gives its expectation (tests/boot_pixels.frame, or tests/boot_pixels.<frame>.frame for another frame)",
      );
    }, 60_000);

    it("links a driver from drivers/, with its header on the include path, and leaves a broken one out", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      for (const [path, text] of ECHO_DRIVER) await put(workspace, path, text);
      await put(workspace, "drivers/broken.c", BROKEN_C);
      const booted = make(workspace, "boot", "TEST=echo");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 60_000);

    it("builds and runs tools/<name>.c before the boot, and the kernel reads what the tool wrote", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "blob", {
        main: MODULE_KMAIN,
        expect: `module: ${BLOB_TEXT}\n`,
      });
      await put(workspace, "tools/blob.c", BLOB_TOOL);
      await put(workspace, "tests/boot_blob.qemu", "-initrd\nbuild/blob.bin\n");
      const booted = make(workspace, "boot", "TEST=blob");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
      const written = await readFile(join(workspace, "build/blob.bin"), "utf8");
      expect(written).toBe(`${BLOB_TEXT}\n`);
      expect((await readdir(join(workspace, "build"))).toSorted()).toEqual([
        "blob.bin",
        "tools",
      ]);
      expect(await readdir(join(workspace, "build/tools"))).toEqual(["blob"]);
    }, 60_000);

    it("fails the boot test after the output of a tool that ends with status 3, and after the compiler's text of one that does not compile", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "bad", {
        main: kmainSource("bad", EXIT_OK),
        expect: "bad\n",
      });
      await put(workspace, "tools/bad.c", FAILING_TOOL);
      const failed = make(workspace, "boot", "TEST=bad");
      expect(failed.status).not.toBe(0);
      expect(recipeLines(failed.stderr)).toEqual([
        "tool says no",
        "FAIL boot bad: build/tools/bad ended with status 3",
      ]);
      const undeclared = "int main(void) { return undeclared_tool_name; }\n";
      await put(workspace, "tools/bad.c", undeclared);
      const broken = make(workspace, "boot", "TEST=bad");
      expect(broken.status).not.toBe(0);
      const lines = recipeLines(broken.stderr);
      expect(lines.at(-1)).toBe("FAIL boot bad: tools/bad.c does not compile");
      expect(lines.slice(0, -1).join("\n")).toContain("undeclared_tool_name");
    }, 120_000);

    it("passes a boot test that has none of the new files, prints nothing and leaves build/ empty", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "plain", {
        main: kmainSource("plain", EXIT_OK),
        expect: "plain\n",
      });
      const booted = make(workspace, "boot", "TEST=plain");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
      expect(await readdir(join(workspace, "build"))).toEqual([]);
    }, 60_000);
  },
);
