import type { DriverConventionsInput } from "./inventionDriverConventions.js";
import { KERNEL_MARKER } from "./inventionRunnerFiles.js";
import {
  DEVICES_MARKER,
  DRIVERS_MARKER,
  KERNEL64_MARKER,
} from "./inventionRunnerInference.js";

/** Kernel details evidenced by the workspace runner facts. */
export interface KernelBriefFacts {
  readonly x64: boolean;
  readonly drivers?: DriverConventionsInput;
}

export const kernelBriefFactsOf = (
  files: readonly string[],
): KernelBriefFacts | undefined =>
  files.includes(KERNEL_MARKER)
    ? {
        x64: files.includes(KERNEL64_MARKER),
        ...(files.includes(DEVICES_MARKER) && {
          drivers: {
            driversFolder: files.includes(DRIVERS_MARKER),
            frameFiles: "per-frame",
            frameHelper: files.includes("arch/frame.h"),
            mmioHelper: files.includes("arch/mmio.h"),
          },
        }),
      }
    : undefined;

const GUEST_WORK =
  /\b(?:guest image|user[- ]space|user mode|user programs?|ring 3|initrd|initramfs)\b|(?:^|\s)user\/|\.image\b/iu;

export const guestConventions = (work: string): string =>
  GUEST_WORK.test(work)
    ? [
        "## Guest conventions",
        "",
        "- Separate the guest ABI, startup code and linker script from kernel code. Build the guest with `ia invention-image --manifest tests/boot_<name>.image --out build/guest.cpio`.",
        "- In the manifest, list every source including startup code in each `program /guest/path <source> ...` entry. Use `file /guest/path <workspace path>` for data. The default target is freestanding static i386 with `user/user.ld`. Set `cflags` and `ldscript` for a different guest ABI.",
        "- To test the guest at boot, identify the test command that loads this cpio archive as an initrd. List guest inputs with their owning leaves and keep generated archives in the build directory.",
      ].join("\n")
    : "";

const PLAN_INTRO =
  "This is a freestanding 32-bit x86 kernel workspace (multiboot v1) that boots under QEMU. The C conventions above hold for its `src/` modules; these rules add to them.";
const BUILDER_INTRO =
  "This is a freestanding 32-bit x86 kernel workspace (multiboot v1) that boots under QEMU. The comment at the top of `Makefile` is the full contract.";
const INTRO_64 =
  "This is a freestanding x86-64 kernel workspace. QEMU loads the multiboot v1 image in 32-bit mode. The scaffold maps the first GiB one-to-one and enters long mode before calling `kmain`. See the Makefile for the build contract.";

/** The files the kernel scaffold wrote: they belong to the workspace, not to any leaf. */
const SCAFFOLD_FILES =
  "`Makefile`, `arch/boot.S`, `arch/linker.ld` (it defines `kernel_start` and `kernel_end`: declare them as `extern char kernel_start[], kernel_end[];`), `arch/io.h` (`outb inb outw inw outl inl`), `arch/qemu_exit.h` (`qemu_exit`), `arch/frame.h`, `arch/mmio.h` and `tests/check.h`";

const NAME_RULE =
  "Name `arch/` files and boot tests with letters, digits and `_` only (`arch/virtio_gpu.c`, not `arch/virtio-gpu.c`), and never `kernel`, which is reserved for the real kernel: IA finds no boot test for any other name. Keep `src/` and `arch/` flat and write assembly as `.S`: the Makefile builds only `src/*.c`, `arch/*.c` and `arch/*.S`, so a file in a subfolder or an `arch/<name>.s` is never compiled.";
const ENTRY_RULE =
  "`arch/boot.S` calls `kmain(unsigned int magic, unsigned int info)` with the multiboot magic `0x2BADB002` and the address of the multiboot information (`mem_lower` at offset 4 and `mem_upper` at offset 8, both in KiB); `void kmain(void)` also works.";
const HEADERS_RULE =
  "There is no libc and no libgcc in the kernel: include only `stdint.h`, `stddef.h`, `stdarg.h` and `stdbool.h`, and never divide or take the remainder of a 64-bit value. `src/` code is compiled for the 32-bit kernel as well as for the host tests, so it obeys this too.";
const HEADERS_64 =
  "Kernel modules are freestanding and have no libc or libgcc. Use only `stdint.h`, `stddef.h`, `stdarg.h` and `stdbool.h`. Keep the kernel red zone disabled and avoid floating-point and SIMD code until their state is managed.";
const LINK_RULE =
  "Every `arch/` and `src/` file except `src/kmain.c` is linked into every kernel as a library, so every global name is unique in the workspace, and a boot test defines only `kmain` and static helpers. Both folders are on the include path of the kernel (`-Isrc -Iarch`), so no two headers share a file name.";
const EXPECT_RULE =
  "An expect file holds the expected serial lines, one per line and at least one. Each must appear, in order, as a substring of a serial line of its own, and extra serial output is allowed, so make each line specific enough not to match by accident (`not ok` contains `ok`).";
const EXIT_RULE =
  "A run passes only when the kernel ends it with `qemu_exit(0)` and every expected line was found. End a failing run with `qemu_exit(n)`, n from 1 to 61 (statuses 3 to 123): higher statuses are also what `timeout` and signals report.";

const PLAN_RULES: readonly string[] = [
  'Pure logic (formatting, allocators, queues, the run queue of a scheduler) goes in `src/` modules with host unit tests and the test_command `["make","test","TESTS=tests/test_x.c"]`.',
  'Hardware code goes in `arch/<name>.c`, or in `arch/<name>.S` for assembly such as interrupt stubs, with a boot test: list `tests/boot_<name>.c` and `tests/boot_<name>.expect` in the files of the leaf and give it the test_command `["make","boot","TEST=<name>"]` (for `arch/x.c`: `["make","boot","TEST=x"]`).',
  NAME_RULE,
  "Follow the boot order: entry (scaffolded), then the serial console, GDT, IDT with exception and IRQ stubs, PIC and PIT, page frames, then kernel threads and a scheduler.",
  `The scaffold wrote ${SCAFFOLD_FILES}. No leaf plans or edits them.`,
  ENTRY_RULE,
  HEADERS_RULE,
  "If anything needs `memcpy`, `memmove`, `memset` or `memcmp` (gcc may call them on its own), one early `src/` leaf supplies all four.",
  LINK_RULE,
  'One leaf, planned last so that it can depend on the others, owns `src/kmain.c` and `tests/boot_kernel.expect`: its `kmain` starts each part in the boot order, prints a final marker and ends with `qemu_exit(0)`. Its test_command is `["make","boot"]`.',
  'The root split has integration "tests" and the test_command `["make","test"]`: with no test named, `make test` runs every host test, every boot test and the real kernel.',
  EXPECT_RULE,
  EXIT_RULE,
];

const BUILDER_RULES: readonly string[] = [
  "A boot test is two files. `tests/boot_<name>.c` defines `kmain`, includes `qemu_exit.h`, prints over COM1 (through the serial module once it exists) and ends with `qemu_exit(0)`. `tests/boot_<name>.expect` holds its expected serial lines.",
  LINK_RULE,
  EXPECT_RULE,
  EXIT_RULE,
  "Run a boot test with `make boot TEST=<name>`, the real kernel (`src/kmain.c`, checked against `tests/boot_kernel.expect`) with `make boot`, and a host test with `make test TESTS=tests/test_<x>.c`. A failed boot prints the end of the serial output and, last, a line that starts with `FAIL boot`.",
  "A host test `tests/test_<x>.c` includes `check.h`, uses `CHECK(cond)` and has its own `main` that returns 0. It runs on the host and may use libc.",
  ENTRY_RULE,
  HEADERS_RULE,
  "`memcpy`, `memmove`, `memset` and `memcmp` come from one `src/` module of the kernel (gcc may call them on its own): define none of them in any other file.",
  NAME_RULE,
  `Do not edit the scaffolded files: ${SCAFFOLD_FILES}.`,
];

const section = (intro: string, rules: readonly string[]): string =>
  [
    "## Kernel conventions",
    "",
    intro,
    ...rules.map((rule) => `- ${rule}`),
  ].join("\n");

const renderKernel = (
  intro: string,
  rules: readonly string[],
  facts?: KernelBriefFacts,
): string =>
  section(
    facts?.x64 === true ? INTRO_64 : intro,
    rules.map((rule) => {
      if (rule === HEADERS_RULE && facts?.x64 === true) return HEADERS_64;
      if (rule === NAME_RULE && facts?.drivers !== undefined)
        return "Use letters, digits and underscores for boot names. Reserve `kernel` for the real kernel. Keep sources flat within each source directory and use `.S` for assembly. Follow the Makefile for the directories it compiles.";
      if (rule === LINK_RULE && facts?.drivers !== undefined)
        return "Give every linked global and include name a unique name. Boot tests define `kmain` and static helpers. Use `arch/` for kernel glue and check the Makefile for `drivers/` and nested part sources.";
      return rule;
    }),
  );

/**
 * The section `## Kernel conventions` of a planner brief in a kernel workspace: where pure and
 * hardware code go and how each leaf is tested, the boot order, what the scaffold wrote, the rules
 * of freestanding code, the leaf that owns the real kernel, the root split's test and the expect rule.
 */
export const kernelPlannerConventions = (facts: KernelBriefFacts): string =>
  renderKernel(PLAN_INTRO, PLAN_RULES, facts);

export const KERNEL_PLAN_CONVENTIONS = renderKernel(PLAN_INTRO, PLAN_RULES);

/**
 * The section `## Kernel conventions` of a builder brief: what a boot test is, how to run it, and
 * the header, linking and naming rules of the planner text. `bootFiles` are the node's boot test
 * files (`tests/boot_<name>.c`, `tests/boot_<name>.expect`); they are named first when there are any.
 */
export const kernelBuilderConventions = (
  bootFiles: readonly string[],
  facts?: KernelBriefFacts,
): string => {
  const named = bootFiles.map((file) => `\`${file}\``).join(", ");
  const own = named === "" ? [] : [`This node's boot test files: ${named}.`];
  return renderKernel(BUILDER_INTRO, [...own, ...BUILDER_RULES], facts);
};
