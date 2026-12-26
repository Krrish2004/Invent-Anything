import { kernelScaffoldFiles } from "./InventionKernelScaffold.js";
import { KERNEL64_ARCH_FILES } from "./InventionKernelScaffoldArch64.js";
import type { KernelVariant } from "./InventionKernelScaffoldVariant.js";

/**
 * The 64-bit workspace of `ia invent --runner kernel64`: x86_64 in long mode, loaded by multiboot
 * v1, and the linked image converted to the 32-bit ELF container QEMU's multiboot loader takes.
 * The notes are the header lines of this target: one string per comment line, about 100 columns,
 * with no backtick, no template placeholder and no line break.
 */
export const KERNEL64_VARIANT: KernelVariant = {
  runner: "kernel64",
  arch: "x86_64",
  bits: "64-bit",
  summary: "freestanding x86_64 in long mode, multiboot v1",
  cflags: "-m64 -mno-red-zone -mgeneral-regs-only",
  ldflags: "-m elf_x86_64 -z max-page-size=0x1000",
  objcopy: "objcopy -O elf32-i386",
  notes: [
    "arch/boot.S starts in 32-bit protected mode, checks the CPU and enters long mode, then calls",
    "kmain(unsigned int magic, unsigned int info) with the multiboot magic (0x2BADB002) and the",
    "address of the multiboot information; void kmain(void) also works. Turn the information address",
    "into a pointer through uintptr_t: a direct cast does not compile under -Werror.",
    "The entry code maps only the first GiB of memory, one to one, with writable 2 MiB pages: an access",
    "at or above 1 GiB faults until the kernel maps the page itself.",
    "long and pointers have 8 bytes as in the host tests, and 64-bit division links. The compiler",
    "uses only the general registers (no float, no double, no SSE) and the red zone is off.",
    "There is no IDT, so an exception resets the machine (QEMU exit status 0); the 64-bit compiler",
    "finds the libc headers, but nothing links against libc.",
    "build/kernel.elf is a 32-bit ELF container around 64-bit code: read it with objdump -d -M x86-64,",
    "and only the entry code from _start up to long_mode without -M (that part is 32-bit code).",
    "A CPU without long mode ends the run with status 251 and the serial line boot: no long mode.",
  ],
};

/** Relative path and body of each file written for a 64-bit kernel workspace. */
export const KERNEL64_SCAFFOLD_FILES: readonly (readonly [string, string])[] =
  kernelScaffoldFiles(KERNEL64_VARIANT, KERNEL64_ARCH_FILES);
