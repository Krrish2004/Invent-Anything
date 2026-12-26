import { describe, expect, it } from "vitest";

import { makeVariable } from "../../tests/fixtures/inventionKernelMakefileAwk.js";
import { KERNEL_BOOT_RULES } from "./InventionKernelScaffoldBoot.js";
import { KERNEL_BOOT_HELP } from "./InventionKernelScaffoldBootHelp.js";

const lines = KERNEL_BOOT_HELP.split("\n");

/** The ten lines the v19 header had on a run, the expect file, the failure line and TEST. */
const MOVED: readonly string[] = [
  "# A run ends when the kernel calls qemu_exit(code) (arch/qemu_exit.h). QEMU then exits with status",
  "# 2*code+1: qemu_exit(0) gives 1, the only status that passes. Use failure codes 1 to 61 (statuses",
  "# 3 to 123): higher statuses are also what timeout and signals report. A code above 126 counts as",
  "# 126 (status 253). 255 means kmain returned, 0 that the machine reset (often a triple fault), 124",
  "# or 137 that BOOT_TIMEOUT (seconds, default 20) ended the run.",
  "# After status 1 the expect file is checked: each line that is not blank must be found, as a",
  "# substring, in a serial line of its own, in order. Extra serial output is allowed; a file with no",
  "# such line fails. Write lines that cannot match by accident (not ok contains ok).",
  "# A failed run prints the end of the serial output and, last, one line: FAIL boot <name>: <reason>.",
  "# TEST counts only as a make argument (never from the environment), and TEST=kernel is reserved.",
];

/** The text of the comment as one line: the hash signs and the line breaks are taken out. */
const flowed = lines.map((line) => line.replace(/^# ?/u, "")).join(" ");

describe("kernel boot help", () => {
  it("is comment lines only, without a backtick or a template placeholder, and ends with a newline", () => {
    expect(KERNEL_BOOT_HELP.endsWith("\n")).toBe(true);
    expect(KERNEL_BOOT_HELP.endsWith("\n\n")).toBe(false);
    for (const line of lines.slice(0, -1))
      expect(line === "#" || line.startsWith("# "), line).toBe(true);
    expect(KERNEL_BOOT_HELP).not.toContain("`");
    expect(KERNEL_BOOT_HELP).not.toContain("${");
  });

  it("starts with the ten lines of the v19 header, unchanged", () => {
    expect(lines.slice(0, MOVED.length)).toEqual(MOVED);
    expect(lines[MOVED.length]).toBe("#");
  });

  it("says how a boot test attaches devices and where the arguments go", () => {
    for (const said of [
      "tests/boot_<name>.qemu (tests/boot_kernel.qemu for the real kernel)",
      "extra QEMU arguments, one per line.",
      "no quotes, no shell expansion, inner spaces stay.",
      "Blank lines and lines that start with # are skipped.",
      "An option and its value are two lines (-m, then 64M).",
      "in file order, after the fixed ones that make qemu-args prints.",
    ])
      expect(flowed, said).toContain(said);
  });

  it("names every option the boot rules refuse, and the two other refusals", () => {
    const names = makeVariable(KERNEL_BOOT_RULES, "BOOT_CONTROLLED").split(" ");
    const listed = names.map((name) => `-${name}`).join(" ");
    expect(flowed).toContain(`(${listed}, also when written with two dashes)`);
    for (const said of [
      "Refused, each with its line number and before anything is built:",
      "an option with its value on the same line",
      "a value that puts a character device on stdio (stdio, mon:stdio or backend=stdio)",
    ])
      expect(flowed, said).toContain(said);
  });

  it("states the frame rule: a request that no frame file answers fails the run", () => {
    for (const said of [
      "A serial line that is FRAME, or that starts with FRAME and a space, is a frame request",
      "Print no other line of that shape.",
      "A request that no frame file answers fails the run, whatever its exit status.",
    ])
      expect(flowed, said).toContain(said);
  });

  it("says what a host tool is, when it runs and where it writes", () => {
    for (const said of [
      "tools/<name>.c (tools/kernel.c for the real kernel) is the host program of boot test <name>",
      "It may include the headers of src/, but it is compiled alone: no src/*.c is linked with it.",
      "compiles it with the host flags (CFLAGS) into build/tools/<name>",
      "after the kernel is built and before QEMU starts, within BOOT_TIMEOUT.",
      "writes only under build/ and names what it writes after its test (build/<name>.img)",
      "the .qemu file of the test names that path.",
      "A tool that does not compile or link, or that ends with a status other than 0, fails the boot test",
      "fails the boot test after its own output; a tool that works prints nothing.",
    ])
      expect(flowed, said).toContain(said);
  });
});

describe("kernel boot help: frame files, the harness and DEBUG=1", () => {
  it("names both frame files, the real kernel's frame, and the two failures", () => {
    for (const said of [
      "tests/boot_<name>.frame holds the checks of the frame <name>, the name of the boot test",
      "(tests/boot_kernel.frame for the real kernel)",
      "tests/boot_<name>.<frame>.frame",
      "A frame file whose frame the kernel never requests fails the run",
      "a request that no frame file answers",
    ])
      expect(flowed, said).toContain(said);
  });

  it("points the frame paragraph at the two helper headers", () => {
    for (const said of [
      "arch/frame.h gives frame_request(name), which prints that line and waits for the one byte the",
      "boot run sends once the picture is taken. arch/mmio.h gives mmio_read8, mmio_read16, mmio_read32,",
      "mmio_write8, mmio_write16 and mmio_write32 for device memory.",
    ])
      expect(flowed, said).toContain(said);
  });

  it("describes the required harness and the evidence left after a failure", () => {
    for (const said of [
      ".rea-boot.mk at the workspace root sets the make variable REA_BOOT",
      "ia invent writes the file when it scaffolds the workspace and writes it again when it meets it",
      "the Makefile includes it",
      "Pass REA_BOOT=<command> to make to give another command",
      "Frame, trace, guest test, dialog, image and sweep files require that command, as does DEBUG=1.",
      "If REA_BOOT is unavailable, the test fails instead of booting without its checks or guest image.",
      "build/failed_<name>/",
    ])
      expect(flowed, said).toContain(said);
  });

  it("documents the five additional harness side files", () => {
    for (const extension of ["trace", "tests", "dialog", "image", "sweep"])
      expect(flowed).toContain(`tests/boot_<name>.${extension}`);
    expect(flowed).toContain("up to 16 variants");
  });

  it("says DEBUG=1 is a make argument only, what the kept folder holds and how an EIP is looked up", () => {
    for (const said of [
      "DEBUG=1 counts only as a make argument (never from the environment), like TEST.",
      "It sends the boot test through the harness with the CPU interrupt log.",
      "The run keeps the folder build/debug_<name>/ with kernel.elf, the image that was booted",
      "after a failure also qemu.log and the pictures of the frames that failed",
      "Look up an EIP with objdump -d on its kernel.elf.",
    ])
      expect(flowed, said).toContain(said);
  });
});
