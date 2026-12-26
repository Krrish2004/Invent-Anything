import { describe, expect, it } from "vitest";
import { KERNEL_EXPECT } from "./inventionBootTestCommand.js";
import {
  KERNEL_PLAN_CONVENTIONS,
  kernelBuilderConventions,
} from "./inventionKernelConventions.js";
import { RUNNER_FILES } from "./inventionRunnerFiles.js";

const PAIR = ["tests/boot_serial.c", "tests/boot_serial.expect"];
const BUILDER = kernelBuilderConventions(PAIR);

const bulletsOf = (text: string): string[] =>
  text.split("\n").filter((line) => line.startsWith("- "));

/** The rules of freestanding code and of a boot run, which planner and builder read in the same words. */
const SHARED = [
  "There is no libc and no libgcc in the kernel",
  "`stdint.h`, `stddef.h`, `stdarg.h` and `stdbool.h`",
  "never divide or take the remainder of a 64-bit value",
  "`memcpy`, `memmove`, `memset`",
  "`memcmp`",
  "is linked into every kernel as a library, so every global name is unique in the workspace",
  "a boot test defines only `kmain` and static helpers",
  "(`-Isrc -Iarch`), so no two headers share a file name",
  "`kmain(unsigned int magic, unsigned int info)`",
  "`0x2BADB002`",
  "`extern char kernel_start[], kernel_end[];`",
  "with letters, digits and `_` only",
  "never `kernel`, which is reserved for the real kernel",
  "Keep `src/` and `arch/` flat and write assembly as `.S`",
  "the Makefile builds only `src/*.c`, `arch/*.c` and `arch/*.S`",
  "a file in a subfolder or an `arch/<name>.s` is never compiled",
  "one per line and at least one",
  "in order, as a substring of a serial line of its own",
  "specific enough not to match by accident",
  "A run passes only when the kernel ends it with `qemu_exit(0)`",
  "End a failing run with `qemu_exit(n)`, n from 1 to 61 (statuses 3 to 123)",
];

describe("KERNEL_PLAN_CONVENTIONS", () => {
  const text = KERNEL_PLAN_CONVENTIONS;

  it("is one section of bullets under its heading", () => {
    expect(text.startsWith("## Kernel conventions\n\nThis is a")).toBe(true);
    expect(text).not.toContain("\n\n- ");
    expect(bulletsOf(text)).toHaveLength(13);
    expect(text.split("\n")).toHaveLength(16);
  });

  it("says where pure and hardware code go and how each leaf is tested", () => {
    for (const phrase of [
      'goes in `src/` modules with host unit tests and the test_command `["make","test","TESTS=tests/test_x.c"]`',
      "Hardware code goes in `arch/<name>.c`, or in `arch/<name>.S` for assembly such as interrupt stubs, with a boot test",
      "list `tests/boot_<name>.c` and `tests/boot_<name>.expect` in the files of the leaf",
      'the test_command `["make","boot","TEST=<name>"]` (for `arch/x.c`: `["make","boot","TEST=x"]`)',
    ])
      expect(text).toContain(phrase);
  });

  it("gives the boot order from the scaffolded entry to the scheduler", () => {
    const steps = [
      "entry (scaffolded)",
      "the serial console",
      "GDT",
      "IDT with exception and IRQ stubs",
      "PIC and PIT",
      "page frames",
      "kernel threads and a scheduler",
    ];
    const order = bulletsOf(text).find((line) => line.includes("boot order"));
    const places = steps.map((step) => order?.indexOf(step) ?? -1);
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("gives the real kernel to one last leaf and the whole suite to the root split", () => {
    for (const phrase of [
      "One leaf, planned last so that it can depend on the others, owns `src/kmain.c` and `tests/boot_kernel.expect`",
      "prints a final marker and ends with `qemu_exit(0)`",
      'Its test_command is `["make","boot"]`.',
      'The root split has integration "tests" and the test_command `["make","test"]`',
      "runs every host test, every boot test and the real kernel",
      "one early `src/` leaf supplies all four",
    ])
      expect(text).toContain(phrase);
    expect(text).toContain(`\`${KERNEL_EXPECT}\``);
  });

  it("names every scaffolded file as planned by no leaf", () => {
    const line = bulletsOf(text).find((one) => one.includes("The scaffold"));
    for (const file of RUNNER_FILES)
      if (file.startsWith("arch/")) expect(line).toContain(`\`${file}\``);
    expect(line).toContain("`Makefile`");
    expect(line).toContain("`tests/check.h`");
    expect(line).toContain("`outb inb outw inw outl inl`");
    expect(line?.endsWith("No leaf plans or edits them.")).toBe(true);
  });

  it("states the rules of freestanding code and of a boot run", () => {
    for (const phrase of SHARED) expect(text, phrase).toContain(phrase);
  });
});

describe("kernelBuilderConventions", () => {
  it("names the boot test files it is given, first", () => {
    expect(BUILDER.startsWith("## Kernel conventions\n\n")).toBe(true);
    expect(bulletsOf(BUILDER)[0]).toBe(
      "- This node's boot test files: `tests/boot_serial.c`, `tests/boot_serial.expect`.",
    );
    expect(bulletsOf(kernelBuilderConventions([KERNEL_EXPECT]))[0]).toBe(
      "- This node's boot test files: `tests/boot_kernel.expect`.",
    );
  });

  it("gives a node without boot test files the same rules and no file line", () => {
    const plain = kernelBuilderConventions([]);
    expect(plain).not.toContain("This node's boot test files");
    expect(bulletsOf(plain)).toEqual(bulletsOf(BUILDER).slice(1));
    expect(bulletsOf(plain)).toHaveLength(11);
  });

  it("says what a boot test is and how to run each kind of test", () => {
    for (const phrase of [
      "A boot test is two files.",
      "`tests/boot_<name>.c` defines `kmain`, includes `qemu_exit.h`, prints over COM1 (through the serial module once it exists) and ends with `qemu_exit(0)`",
      "`tests/boot_<name>.expect` holds its expected serial lines",
      "Run a boot test with `make boot TEST=<name>`",
      "the real kernel (`src/kmain.c`, checked against `tests/boot_kernel.expect`) with `make boot`",
      "a host test with `make test TESTS=tests/test_<x>.c`",
      "a line that starts with `FAIL boot`",
      "includes `check.h`, uses `CHECK(cond)` and has its own `main` that returns 0",
      "define none of them in any other file",
    ])
      expect(BUILDER).toContain(phrase);
  });

  it("forbids editing the scaffolded files, each by name", () => {
    const line = bulletsOf(BUILDER).at(-1);
    expect(line?.startsWith("- Do not edit the scaffolded files:")).toBe(true);
    for (const file of RUNNER_FILES)
      if (file.startsWith("arch/")) expect(line).toContain(`\`${file}\``);
    expect(line).toContain("`Makefile`");
    expect(line).toContain("`tests/check.h`");
  });

  it("repeats the planner's rules of freestanding code and of a boot run", () => {
    for (const phrase of SHARED) expect(BUILDER, phrase).toContain(phrase);
  });
});
