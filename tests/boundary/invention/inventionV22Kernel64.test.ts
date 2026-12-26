import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { checkMultibootImage } from "../../../src/domain/invention/inventionMultibootCheck.js";
import {
  haveKernel64Tools,
  kernel64Workspace,
} from "../../fixtures/inventionKernel64Fixture.js";
import {
  COM1_SOURCE,
  EXIT_OK,
  kernelWorkspace,
  kmainSource,
  make,
  recipeErrorLines,
  writeAddModule,
  writeBootTest,
} from "../../fixtures/inventionKernelFixture.js";

const KERNEL_OK = kmainSource("kernel ok", EXIT_OK);
/** A kmain that never returns: the run ends at the time limit. */
const NEVER_EXIT = "  for (;;) {}\n";

/**
 * An empty interrupt table and then an interrupt: a triple fault, which resets the machine. In
 * 64-bit code the operand of lidt is ten bytes: a 16-bit limit and a 64-bit base.
 */
const TRIPLE_FAULT = `  static const struct {
    unsigned short limit;
    unsigned long long base;
  } __attribute__((packed)) no_idt = {0, 0};
  __asm__ volatile("lidt %0; int $3" : : "m"(no_idt));
  for (;;) {}
`;

/** Prints its marker only when the entry code and the linker script gave it what they promise. */
const MULTIBOOT_KMAIN = `#include <stdint.h>
${COM1_SOURCE}extern char kernel_start[], kernel_end[];
void kmain(unsigned int magic, unsigned int info) {
  const uint32_t *mbi = (const uint32_t *)(uintptr_t)info;
  serial_init();
  if (magic == 0x2BADB002u && mbi[2] != 0 &&
      (uintptr_t)kernel_end > (uintptr_t)kernel_start &&
      sizeof(long) == 8 && sizeof(void *) == 8)
    puts_com1("multiboot ok\\n");
  qemu_exit(0);
}
`;

/** Prints one unsigned 64-bit number in decimal over COM1, one digit at a time. */
const PUTU = `static void putu_com1(uint64_t value) {
  char digits[21];
  int at = 21;
  do {
    digits[--at] = (char)('0' + (int)(value % 10u));
    value /= 10u;
  } while (value != 0);
  for (; at < 21; at++) putc_com1(digits[at]);
}
`;

/** Divides by the magic, which the compiler cannot know, and prints the quotient and the remainder. */
const DIVISION_KMAIN = `#include <stdint.h>
${COM1_SOURCE}${PUTU}
void kmain(unsigned int magic, unsigned int info) {
  const uint64_t divisor = magic;
  const uint64_t dividend = divisor * 1000000000ull + 123456789ull;
  (void)info;
  serial_init();
  putu_com1(dividend / divisor);
  puts_com1(" ");
  putu_com1(dividend % divisor);
  puts_com1("\\n");
  qemu_exit(0);
}
`;

/** Writes one word at 64 MiB, beyond the first 2 MiB page of the map, and reads it back. */
const MEMORY_KMAIN = `#include <stdint.h>
${COM1_SOURCE}
void kmain(void) {
  volatile uint64_t *slot =
      (volatile uint64_t *)(uintptr_t)(64u * 1024u * 1024u);
  serial_init();
  *slot = 0x1122334455667788ull;
  if (*slot == 0x1122334455667788ull) puts_com1("memory ok\\n");
  qemu_exit(0);
}
`;

/** A source the 64-bit kernel compiler refuses: a function that returns a double. */
const DOUBLE_C = "double x_value(void) {\n  return 1.5;\n}\n";

const TEST_X_C = `#include "check.h"
double x_value(void);
int main(void) {
  CHECK(x_value() > 1.0);
  return 0;
}
`;

/** The multiboot magic, the first argument the entry code gives kmain. */
const MAGIC = 0x2badb002;

const TITLE =
  "skipped without make, cc -m64 -mno-red-zone -mgeneral-regs-only, ld, ar, awk, timeout, objcopy and qemu-system-x86_64 on PATH";

describe.skipIf(!haveKernel64Tools)(
  `64-bit kernel workspace: boots, exits and waits (${TITLE})`,
  () => {
    it("boots the real kernel, matches its expect file and prints nothing", async () => {
      const workspace = await kernel64Workspace(KERNEL_OK);
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 60_000);

    it("fails with status 3, 255, 253 and 0 for the four ways a kernel ends", async () => {
      const endings: readonly (readonly [string, string])[] = [
        ["  qemu_exit(1);\n", "QEMU exit status 3 ("],
        ["", "QEMU exit status 255 ("],
        ["  qemu_exit(200);\n", "QEMU exit status 253 ("],
        [TRIPLE_FAULT, "QEMU exit status 0 ("],
      ];
      for (const [ending, status] of endings) {
        const workspace = await kernel64Workspace(
          kmainSource("kernel ok", ending),
        );
        const booted = make(workspace, "boot");
        expect(booted.status, ending).not.toBe(0);
        expect(booted.stderr, ending).toContain(status);
      }
    }, 120_000);

    it("runs a boot test in place of the real kmain", async () => {
      const workspace = await kernel64Workspace(KERNEL_OK);
      await writeBootTest(workspace, "smoke", {
        main: kmainSource("smoke", EXIT_OK),
        expect: "smoke\n",
      });
      const booted = make(workspace, "boot", "TEST=smoke");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 60_000);

    it("fails within the time limit when the kernel never exits", async () => {
      const workspace = await kernel64Workspace(
        kmainSource("kernel ok", NEVER_EXIT),
      );
      const started = Date.now();
      const booted = make(workspace, "boot", "BOOT_TIMEOUT=5");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("QEMU exit status 124 (");
      expect(Date.now() - started).toBeLessThan(30_000);
    }, 60_000);
  },
);

describe.skipIf(!haveKernel64Tools)(
  `64-bit kernel workspace: the entry, the map and the division (${TITLE})`,
  () => {
    it("prints its marker for the magic, mem_upper, the linker symbols and 8-byte sizes", async () => {
      const workspace = await kernel64Workspace(
        MULTIBOOT_KMAIN,
        "multiboot ok\n",
      );
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);

    it("prints the right digits of a 64-bit division by a value the compiler cannot know", async () => {
      const dividend = BigInt(MAGIC) * 1_000_000_000n + 123_456_789n;
      const digits = `${dividend / BigInt(MAGIC)} ${dividend % BigInt(MAGIC)}`;
      const workspace = await kernel64Workspace(DIVISION_KMAIN, `${digits}\n`);
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);

    it("reads back the word written at 64 MiB, beyond the first 2 MiB page", async () => {
      const workspace = await kernel64Workspace(MEMORY_KMAIN, "memory ok\n");
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);
  },
);

describe.skipIf(!haveKernel64Tools)(
  `64-bit kernel workspace: the image, the QEMU arguments and kcheck (${TITLE})`,
  () => {
    it("prints qemu-system-x86_64 and then the nine lines of the 32-bit list", async () => {
      const workspace64 = await kernel64Workspace(KERNEL_OK);
      const workspace32 = await kernelWorkspace(KERNEL_OK);
      const args64 = make(workspace64, "qemu-args");
      const args32 = make(workspace32, "qemu-args");
      expect(args64.status, args64.stderr).toBe(0);
      expect(args32.status, args32.stderr).toBe(0);
      const lines64 = args64.stdout.split("\n").filter((line) => line !== "");
      const lines32 = args32.stdout.split("\n").filter((line) => line !== "");
      expect(lines64).toHaveLength(10);
      expect(lines64[0]).toBe("qemu-system-x86_64");
      expect(lines32[0]).toBe("qemu-system-i386");
      expect(lines64.slice(1)).toEqual(lines32.slice(1));
    }, 60_000);

    it("leaves exactly kernel.elf in build, and its first 8192 bytes pass the multiboot check", async () => {
      const workspace = await kernel64Workspace(KERNEL_OK);
      const built = make(workspace, "kernel");
      expect(built.status, built.stderr).toBe(0);
      expect(await readdir(join(workspace, "build"))).toEqual(["kernel.elf"]);
      const image = await readFile(join(workspace, "build/kernel.elf"));
      const header = checkMultibootImage(image.subarray(0, 8192));
      if (!header.ok) throw header.error;
      expect(header.value.flags).toBe(3);
    }, 60_000);

    it("runs kcheck, boots the kernel and the host test, and refuses a source that returns a double", async () => {
      const workspace = await kernel64Workspace(KERNEL_OK);
      await writeAddModule(workspace);
      const tested = make(workspace, "test");
      expect(tested.status, tested.stderr).toBe(0);
      const booted = tested.stdout.indexOf("== boot kernel\n");
      const hosted = tested.stdout.indexOf("== tests/test_add.c\n");
      expect(booted).toBeGreaterThan(-1);
      expect(hosted).toBeGreaterThan(booted);
      await writeFile(join(workspace, "src/x.c"), DOUBLE_C);
      await writeFile(join(workspace, "tests/test_x.c"), TEST_X_C);
      const refused = make(workspace, "test", "TESTS=tests/test_x.c");
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain(
        "\nFAIL kcheck src/x.c: it does not compile for the kernel (64-bit, freestanding)\n",
      );
      expect(refused.stdout).not.toContain("== tests/test_x.c");
    }, 120_000);

    it("fails with the no-long-mode serial line and status 251 for a .qemu file that asks -cpu pentium", async () => {
      const workspace = await kernel64Workspace(KERNEL_OK);
      await writeFile(
        join(workspace, "tests/boot_kernel.qemu"),
        "-cpu\npentium\n",
      );
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("boot: no long mode");
      expect(recipeErrorLines(booted.stderr).at(-1)).toContain(
        "FAIL boot kernel: QEMU exit status 251 (",
      );
    }, 60_000);
  },
);
