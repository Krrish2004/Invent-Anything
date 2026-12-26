import { describe, expect, it } from "vitest";

import { KERNEL_BOOT_HELP } from "./InventionKernelScaffoldBootHelp.js";
import { kernelMakefileHeader } from "./InventionKernelScaffoldHeader.js";
import {
  KERNEL_VARIANT,
  type KernelVariant,
} from "./InventionKernelScaffoldVariant.js";

/** A target no workspace has, with a conversion step and notes of its own. */
const MADE_UP: KernelVariant = {
  runner: "kernel64",
  arch: "x86_64",
  bits: "64-bit",
  summary: "a made-up target",
  cflags: "-m64",
  ldflags: "-m elf_x86_64",
  objcopy: "objcopy -O elf32-i386",
  notes: ["The first made-up note.", "", "The second made-up note."],
};

const linesOf = (variant: KernelVariant): string[] =>
  kernelMakefileHeader(variant).split("\n");

describe("kernel Makefile header", () => {
  it("names the 32-bit target, its runner and the programs it needs on the first two lines", () => {
    expect(linesOf(KERNEL_VARIANT).slice(0, 2)).toEqual([
      "# Kernel workspace (freestanding i386, multiboot v1, run under QEMU). Written by ia invent --runner kernel.",
      "# It needs only make, cc (gcc), ld, ar, awk, coreutils and qemu-system-i386.",
    ]);
  });

  it("names objcopy after coreutils when the variant converts the image", () => {
    expect(linesOf(MADE_UP).slice(0, 2)).toEqual([
      "# Kernel workspace (a made-up target, run under QEMU). Written by ia invent --runner kernel64.",
      "# It needs only make, cc (gcc), ld, ar, awk, coreutils, objcopy and qemu-system-x86_64.",
    ]);
    const blank = linesOf({ ...MADE_UP, objcopy: " " });
    expect(blank[1]).toBe(
      "# It needs only make, cc (gcc), ld, ar, awk, coreutils and qemu-system-x86_64.",
    );
  });

  it("is comment lines only, without a backtick or a template placeholder, and ends with a newline", () => {
    for (const variant of [KERNEL_VARIANT, MADE_UP]) {
      const header = kernelMakefileHeader(variant);
      expect(header.endsWith("\n")).toBe(true);
      for (const line of header.slice(0, -1).split("\n"))
        expect(line.startsWith("#"), line).toBe(true);
      expect(header).not.toContain("`");
      expect(header).not.toContain("${");
    }
  });

  it("lists drivers/, the side files of a boot test and the host tool in the layout, and DEBUG=1 among the targets", () => {
    const lines = linesOf(KERNEL_VARIANT);
    const layout = lines.indexOf("# Layout");
    const targets = lines.indexOf("# Targets");
    expect(layout).toBeGreaterThan(1);
    expect(targets).toBeGreaterThan(layout);
    for (const line of [
      "#   drivers/<name>.c .S .h  device drivers, kernel only, built and linked as arch/ is",
      "#   tests/boot_<name>.qemu  extra QEMU arguments of that boot test, one per line",
      "#   tests/boot_<name>.frame what the display must show when the kernel asks for the frame <name>",
      "#   tools/<name>.c          host program that make boot builds and runs before boot test <name>",
    ]) {
      expect(lines.indexOf(line), line).toBeGreaterThan(layout);
      expect(lines.indexOf(line), line).toBeLessThan(targets);
    }
    expect(
      lines.indexOf(
        "#   make boot [TEST=<name>] DEBUG=1   the same through the boot harness: a failed run explains its CPU fault",
      ),
    ).toBeGreaterThan(targets);
  });

  it("keeps the layout and target lines of the v19 header", () => {
    const lines = linesOf(MADE_UP);
    for (const line of [
      "#   src/kmain.c             the real kernel's kmain; never part of a host test or a boot test",
      "#   arch/<name>.c .S .h     hardware code, kernel only (arch/boot.S is the entry: do not edit it)",
      "#   tests/boot_<name>.expect, tests/boot_kernel.expect   expected serial lines",
      "#   make test TESTS=tests/test_x.c  kcheck and the named host tests only (also: make test tests/test_x.c)",
      "#   make kernel [TEST=<name>] [KERNEL=<path>]   build only: build/kernel.elf or build/boot_<name>.elf",
      "#   make kcheck                     compile the src/<x>.c of the named host tests with the kernel flags",
      "#   make qemu-args                  print the QEMU program and its fixed arguments, one per line",
    ])
      expect(lines, line).toContain(line);
  });

  it("gives each note of the variant one comment line, after the targets and before the shared rules", () => {
    const lines = linesOf(MADE_UP);
    const first = lines.indexOf("# The first made-up note.");
    expect(first).toBeGreaterThan(lines.indexOf("# Targets"));
    expect(lines.slice(first, first + 4)).toEqual([
      "# The first made-up note.",
      "#",
      "# The second made-up note.",
      "# arch/linker.ld defines kernel_start and kernel_end. Every arch/*.c, arch/*.S, drivers/*.c,",
    ]);
    const own = linesOf(KERNEL_VARIANT);
    for (const note of KERNEL_VARIANT.notes)
      expect(own, note).toContain(`# ${note}`);
    expect(own).not.toContain("# The first made-up note.");
  });

  it("states the shared rules: one library with drivers/, unique header names, a full kcheck, no libc", () => {
    const header = kernelMakefileHeader(KERNEL_VARIANT);
    for (const text of [
      "drivers/*.S and src/*.c except src/kmain.c goes into one library",
      "so give every global a unique name. src/, arch/ and drivers/ are all on the\n",
      "no two headers of the three folders share a file name.\n",
      "\n# A library source that does not compile is left out; its errors print only when the link fails.\n",
      "\n# kcheck compiles each src/<x>.c of the named host tests for the kernel, with every warning of the\n",
      "use only stdint.h, stddef.h, stdarg.h and stdbool.h",
      "memcpy, memmove, memset and memcmp in one src/ module if anything needs them.\n",
    ])
      expect(header, text).toContain(text);
    expect(header).not.toContain("kcheck checks syntax and types only");
    expect(header).not.toContain("array-bounds");
  });

  it("ends with the boot help, after one bare comment line, and repeats none of its lines", () => {
    for (const variant of [KERNEL_VARIANT, MADE_UP]) {
      const header = kernelMakefileHeader(variant);
      expect(header.endsWith(`\n#\n${KERNEL_BOOT_HELP}`)).toBe(true);
      const own = header.slice(0, -KERNEL_BOOT_HELP.length);
      expect(own).not.toContain("A run ends when");
      expect(own).not.toContain("TEST counts only");
    }
  });
});
