import { spawnSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  COM1_SOURCE,
  EXIT_OK,
  haveKernelTools,
  kernelWorkspace,
  kmainSource,
  make,
  writeAddModule,
  writeBootTest,
} from "../../fixtures/inventionKernelFixture.js";

const KERNEL_OK = kmainSource("kernel ok", EXIT_OK);

/** An empty interrupt table and then an interrupt: a triple fault, which resets the machine. */
const TRIPLE_FAULT = `  static const struct {
    unsigned short limit;
    unsigned int base;
  } __attribute__((packed)) no_idt = {0, 0};
  __asm__ volatile("lidt %0; int $3" : : "m"(no_idt));
  for (;;) {}
`;

/** Prints its marker only when the entry code and the linker script gave it what they promise. */
const MULTIBOOT_KMAIN = `${COM1_SOURCE}extern char kernel_start[], kernel_end[];
void kmain(unsigned int magic, unsigned int info) {
  const unsigned int *mbi = (const unsigned int *)info;
  serial_init();
  if (magic == 0x2BADB002u && mbi[2] != 0 &&
      (unsigned int)kernel_end > (unsigned int)kernel_start)
    puts_com1("multiboot ok\\n");
  qemu_exit(0);
}
`;

/** Prints `kernel ok` only through `needed`, which src/needed.c has to supply. */
const NEEDS_SOURCE = `${COM1_SOURCE}int needed(void);
void kmain(void) {
  serial_init();
  if (needed() == 1) puts_com1("kernel ok\\n");
  qemu_exit(0);
}
`;

const X_H = "int x_len(const char *s);\n";

/** Compiles on a 64-bit host only: the kernel build has no string.h, and its long has 4 bytes. */
const HOST_ONLY_C = `#include <string.h>
#include "x.h"
typedef char long_has_8_bytes[sizeof(long) == 8 ? 1 : -1];
int x_len(const char *s) { return (int)strlen(s); }
`;

const TEST_X_C = `#include "check.h"
#include "x.h"
int main(void) {
  CHECK(x_len("abc") == 3);
  return 0;
}
`;

const bootLines = (stdout: string): string[] =>
  stdout.split("\n").filter((line) => line.startsWith("== boot "));

const TITLE =
  "skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH";

describe.skipIf(!haveKernelTools)(
  `kernel workspace rules: expect file and exit status (${TITLE})`,
  () => {
    it("fails an expect file with no line but blank ones, and an empty one", async () => {
      for (const blank of ["\n  \n\t\r\n\r\n", ""]) {
        const workspace = await kernelWorkspace(KERNEL_OK, blank);
        const booted = make(workspace, "boot");
        expect(booted.status).not.toBe(0);
        expect(booted.stderr).toContain(
          "\nFAIL boot kernel: tests/boot_kernel.expect has no expected line\n",
        );
      }
    }, 60_000);

    it("drops one CR at the end of an expect line and skips the blank lines", async () => {
      const withCr = "\r\nkernel ok\r\n\n";
      const workspace = await kernelWorkspace(KERNEL_OK, withCr);
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);

    it("refuses TEST=kernel, the name of the real kernel", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      const refused = make(workspace, "boot", "TEST=kernel");
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain("TEST=kernel is reserved");
    });

    it("ignores a TEST that comes from the environment", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      const booted = spawnSync("make", ["boot"], {
        cwd: workspace,
        encoding: "utf8",
        env: { ...process.env, TEST: "smoke" },
      });
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);

    it("names a missing src/kmain.c instead of failing in the linker", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await rm(join(workspace, "src/kmain.c"));
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("FAIL boot kernel: missing src/kmain.c");
    });

    it("fails at once with status 255 when kmain returns", async () => {
      const workspace = await kernelWorkspace(kmainSource("kernel ok", ""));
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("QEMU exit status 255 (");
    }, 60_000);

    it("clamps the exit code, so neither qemu_exit(200) nor qemu_exit(128) passes", async () => {
      for (const code of ["200", "128"]) {
        const workspace = await kernelWorkspace(
          kmainSource("kernel ok", `  qemu_exit(${code});\n`),
        );
        const booted = make(workspace, "boot");
        expect(booted.status, code).not.toBe(0);
        expect(booted.stderr, code).toContain("QEMU exit status 253 (");
      }
    }, 60_000);

    it("fails with status 0 when the machine resets after a triple fault", async () => {
      const workspace = await kernelWorkspace(
        kmainSource("kernel ok", TRIPLE_FAULT),
      );
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("QEMU exit status 0 (");
    }, 60_000);

    it("shows what QEMU printed when QEMU itself cannot start", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      const broken = "QEMU=qemu-system-i386 -no-such-option";
      const booted = make(workspace, "boot", broken);
      expect(booted.status).not.toBe(0);
      const shown = booted.stderr.indexOf("\nqemu output (last 10 lines):\n");
      const failure = booted.stderr.indexOf(
        "\nFAIL boot kernel: missing line: kernel ok\n",
      );
      expect(shown).toBeGreaterThan(-1);
      expect(failure).toBeGreaterThan(shown);
      expect(booted.stderr.slice(shown, failure)).toContain("-no-such-option");
    }, 60_000);

    it("gives kmain the multiboot magic and information, between kernel_start and kernel_end", async () => {
      const marker = "multiboot ok\n";
      const workspace = await kernelWorkspace(MULTIBOOT_KMAIN, marker);
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);
  },
);

describe.skipIf(!haveKernelTools)(
  `kernel workspace rules: sources and suites (${TITLE})`,
  () => {
    it("boots a test, and prints nothing, while an unrelated source does not compile", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeFile(join(workspace, "arch/broken.c"), "int broken( {\n");
      await writeBootTest(workspace, "smoke", {
        main: kmainSource("smoke", EXIT_OK),
        expect: "smoke\n",
      });
      const booted = make(workspace, "boot", "TEST=smoke");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 60_000);

    it("fails with the compiler error of a needed source, then the link failure", async () => {
      const workspace = await kernelWorkspace(NEEDS_SOURCE);
      await writeFile(
        join(workspace, "src/needed.c"),
        "int needed(void) { return undeclared_name; }\n",
      );
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      const failure = "\nFAIL boot kernel: the kernel does not link\n";
      const compiler = booted.stderr.indexOf("undeclared_name");
      expect(compiler).toBeGreaterThan(-1);
      expect(booted.stderr.indexOf(failure)).toBeGreaterThan(compiler);
    }, 60_000);

    it("names the missing kmain file of a boot test that has only its expect file", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeFile(join(workspace, "tests/boot_ghost.expect"), "x\n");
      const booted = make(workspace, "boot", "TEST=ghost");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain(
        "FAIL boot ghost: missing tests/boot_ghost.c\n",
      );
    });

    it("fails the host test of a source that compiles only for the 64-bit host, as TESTS= or as a goal", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeFile(join(workspace, "src/x.h"), X_H);
      await writeFile(join(workspace, "src/x.c"), HOST_ONLY_C);
      await writeFile(join(workspace, "tests/test_x.c"), TEST_X_C);
      for (const named of ["TESTS=tests/test_x.c", "tests/test_x.c"]) {
        const tested = make(workspace, "test", named);
        expect(tested.status, named).not.toBe(0);
        expect(tested.stderr, named).toContain(
          "\nFAIL kcheck src/x.c: it does not compile for the kernel (32-bit, freestanding)\n",
        );
        expect(tested.stdout, named).not.toContain("== tests/test_x.c");
      }
    }, 60_000);

    it("boots nothing when a host test is named, as TESTS= or as a goal", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeAddModule(workspace);
      for (const named of ["TESTS=tests/test_add.c", "tests/test_add.c"]) {
        const tested = make(workspace, "test", named);
        expect(tested.status, tested.stderr).toBe(0);
        expect(tested.stdout).toContain("== tests/test_add.c\n");
        expect(bootLines(tested.stdout)).toEqual([]);
      }
    }, 60_000);

    it("runs every boot test in name order and then the real kernel, and stops at the first failure", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      for (const name of ["beta", "alpha"])
        await writeBootTest(workspace, name, {
          main: kmainSource(name, EXIT_OK),
          expect: `${name}\n`,
        });
      const all = make(workspace, "boot-all");
      expect(all.status, all.stderr).toBe(0);
      expect(bootLines(all.stdout)).toEqual([
        "== boot alpha",
        "== boot beta",
        "== boot kernel",
      ]);
      await writeFile(
        join(workspace, "tests/boot_alpha.expect"),
        "never printed\n",
      );
      const failed = make(workspace, "boot-all");
      expect(failed.status).not.toBe(0);
      expect(bootLines(failed.stdout)).toEqual(["== boot alpha"]);
      expect(failed.stderr).toContain(
        "\nFAIL boot alpha: missing line: never printed\n",
      );
    }, 120_000);
  },
);
