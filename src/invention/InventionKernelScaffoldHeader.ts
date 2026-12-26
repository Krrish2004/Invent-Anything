import { KERNEL_BOOT_HELP } from "./InventionKernelScaffoldBootHelp.js";
import type { KernelVariant } from "./InventionKernelScaffoldVariant.js";

/** The Layout and Targets tables, the same for every target. They hold no backtick. */
const TABLES: readonly string[] = [
  "#",
  "# Layout",
  "#   src/<x>.c src/<x>.h     pure modules, built for the host tests and for the kernel",
  "#   src/kmain.c             the real kernel's kmain; never part of a host test or a boot test",
  "#   arch/<name>.c .S .h     hardware code, kernel only (arch/boot.S is the entry: do not edit it)",
  "#   drivers/<name>.c .S .h  device drivers, kernel only, built and linked as arch/ is",
  "#   tests/test_<x>.c        host unit test of src/<x>.c (own main, CHECK from tests/check.h)",
  "#   tests/boot_<name>.c     boot test: defines kmain and takes the place of src/kmain.c",
  "#   tests/boot_<name>.expect, tests/boot_kernel.expect   expected serial lines",
  "#   tests/boot_<name>.qemu  extra QEMU arguments of that boot test, one per line",
  "#   tests/boot_<name>.frame what the display must show when the kernel asks for the frame <name>",
  "#   tests/boot_<name>.trace QEMU events that must occur in order",
  "#   tests/boot_<name>.tests guest tests that must report on the serial port",
  "#   tests/boot_<name>.dialog serial expect, send and send-hex steps",
  "#   tests/boot_<name>.image files and guest programs packed into an initrd",
  "#   tests/boot_<name>.sweep QEMU configurations to test, up to 16 variants",
  "#   build/failed_<name>/    evidence from a failed harness run",
  "#   tools/<name>.c          host program that make boot builds and runs before boot test <name>",
  "#   <part>/, <dir>/<part>/  a part: a folder with its own Makefile and src/, such as a nested invention",
  "#",
  "# Targets",
  "#   make test                       the whole suite: kcheck, every boot test (boot-all), every host test",
  "#   make test TESTS=tests/test_x.c  kcheck and the named host tests only (also: make test tests/test_x.c)",
  "#   make boot                       build the real kernel, boot it, compare COM1 with tests/boot_kernel.expect",
  "#   make boot TEST=<name>           the same with tests/boot_<name>.c as kmain and tests/boot_<name>.expect",
  "#   make boot [TEST=<name>] DEBUG=1   the same through the boot harness: a failed run explains its CPU fault",
  "#   make boot-all                   every tests/boot_*.c, then the real kernel when src/kmain.c exists",
  "#   make kernel [TEST=<name>] [KERNEL=<path>]   build only: build/kernel.elf or build/boot_<name>.elf",
  "#   make kcheck                     compile the src/<x>.c of the named host tests with the kernel flags",
  "#   make qemu-args                  print the QEMU program and its fixed arguments, one per line",
  "#",
];

/** The rules both targets share: the linker symbols, the one library, kcheck and the missing libc. */
const SHARED: readonly string[] = [
  "# arch/linker.ld defines kernel_start and kernel_end. Every arch/*.c, arch/*.S, drivers/*.c,",
  "# drivers/*.S and src/*.c except src/kmain.c goes into one library and the linker takes from it only",
  "# what kmain needs, so give every global a unique name. src/, arch/ and drivers/ are all on the",
  "# include path of the kernel, so no two headers of the three folders share a file name.",
  "# A library source that does not compile is left out; its errors print only when the link fails.",
  "# kcheck compiles each src/<x>.c of the named host tests for the kernel, with every warning of the",
  "# kernel build: a source the kernel would leave out fails the run of its own host test.",
  "# There is no libc and no libgcc: use only stdint.h, stddef.h, stdarg.h and stdbool.h, and supply",
  "# memcpy, memmove, memset and memcmp in one src/ module if anything needs them.",
  "# A part's src/*.c except src/kmain.c are built into the host tests and kernel. Its arch/ and",
  "# drivers/ sources except arch/boot.S are built into the kernel. Each part's include folders",
  '# come first for its own sources. Include a part header by relative path: #include "../mm/src/pfa.h".',
  "#",
];

/** One comment line; an empty text gives the bare sign, as between two paragraphs. */
const comment = (text: string): string => (text === "" ? "#" : `# ${text}`);

/**
 * The comment at the top of a kernel workspace Makefile, the contract a builder reads: what the
 * workspace is and which programs it needs, the layout and the targets, the notes of the variant
 * (one line each), the rules both targets share and, last, the boot help. Comment lines only, with
 * no backtick, ending with a newline.
 */
export const kernelMakefileHeader = (variant: KernelVariant): string => {
  const converter = variant.objcopy.trim() === "" ? "" : ", objcopy";
  const top = [
    `# Kernel workspace (${variant.summary}, run under QEMU). Written by ia invent --runner ${variant.runner}.`,
    `# It needs only make, cc (gcc), ld, ar, awk, coreutils${converter} and qemu-system-${variant.arch}.`,
  ];
  const lines = [...top, ...TABLES, ...variant.notes.map(comment), ...SHARED];
  return `${lines.join("\n")}\n${KERNEL_BOOT_HELP}`;
};
