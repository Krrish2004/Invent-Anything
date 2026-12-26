import { KERNEL_ARCH_FILES } from "./InventionKernelScaffoldArch.js";

/**
 * The entry of a 64-bit kernel workspace. The multiboot loader starts it in 32-bit protected mode.
 * It keeps the magic and the information address, checks for long mode, maps the first GiB one to
 * one with 2 MiB pages, enters long mode and calls kmain(magic, info) on a 16 KiB stack. A kmain
 * that returns ends QEMU with status 255, a CPU without long mode with status 251. The file goes
 * through cpp and then GNU as: comments are slash-star only, each closed on its own line, and the
 * text holds no hash sign. The header, the stack and the last line are those of the 32-bit entry.
 */
const BOOT64_S = `/* Multiboot v1 header: page-aligned modules and memory information (flags 0x3). */
.set MAGIC, 0x1BADB002
.set FLAGS, 0x3
.set CHECKSUM, -(MAGIC + FLAGS)

.section .multiboot, "a", @progbits
.align 4
.long MAGIC
.long FLAGS
.long CHECKSUM

/* The page tables that map the first GiB, one page each, then the 16 KiB stack. */
.section .bss
.align 4096
pml4:
.skip 4096
pdpt:
.skip 4096
pd:
.skip 4096
.align 16
stack_bottom:
.skip 16384
stack_top:

/* The GDT: null, 64-bit code (selector 0x08, the L bit set), data (selector 0x10). */
.section .rodata
.align 8
gdt64:
.quad 0
.quad 0x00AF9A000000FFFF
.quad 0x00CF92000000FFFF
/* What lgdt reads in 32-bit code: the 16-bit limit, then the 32-bit address. */
gdt64_ptr:
.word gdt64_ptr - gdt64 - 1
.long gdt64
no_long_mode_text:
.asciz "boot: no long mode\\n"

/* The loader enters _start in 32-bit protected mode with paging and interrupts off. */
.section .text
.code32
.global _start
.type _start, @function
_start:
\t/* The loader leaves the direction flag and the stack pointer undefined: set both first. */
\tcld
\tmov $stack_top, %esp
\t/* %eax is 0x2BADB002 and %ebx the address of the multiboot information. cpuid overwrites both, */
\t/* so they wait in %ebp and %esi, which cpuid, rdmsr, wrmsr and rep stosl leave alone. */
\tmov %eax, %ebp
\tmov %ebx, %esi
\t/* Long mode needs cpuid leaf 0x80000001 to exist and bit 29 of its %edx to be set. */
\tmov $0x80000000, %eax
\tcpuid
\tcmp $0x80000001, %eax
\tjb no_long_mode
\tmov $0x80000001, %eax
\tcpuid
\tbt $29, %edx
\tjnc no_long_mode
\t/* Clear the three tables (12288 bytes, 3072 longs): an entry has 8 bytes and only its low */
\t/* half is written below. rep stosl stores %eax at (%edi), %ecx times, upwards after cld. */
\tmov $pml4, %edi
\txor %eax, %eax
\tmov $3072, %ecx
\trep stosl
\t/* pml4[0] points to pdpt and pdpt[0] to pd, both present and writable (3). */
\tmovl $pdpt + 3, pml4
\tmovl $pd + 3, pdpt
\t/* pd[i] is i << 21 with present, writable and page size (0x83), i from 0 to 511: */
\t/* 512 pages of 2 MiB map the first GiB one to one. */
\txor %ecx, %ecx
1:\tmov %ecx, %eax
\tshl $21, %eax
\tor $0x83, %eax
\tmov %eax, pd(,%ecx,8)
\tinc %ecx
\tcmp $512, %ecx
\tjne 1b
\t/* The order counts: the tables in %cr3, PAE (bit 5 of %cr4), LME (bit 8 of the EFER MSR), */
\t/* and only then PG (bit 31 of %cr0), which makes long mode active. */
\tmov $pml4, %eax
\tmov %eax, %cr3
\tmov %cr4, %eax
\tor $0x20, %eax
\tmov %eax, %cr4
\t/* rdmsr reads MSR %ecx into %edx:%eax and wrmsr writes %edx:%eax back: %edx stays as read. */
\tmov $0xC0000080, %ecx
\trdmsr
\tor $0x100, %eax
\twrmsr
\tmov %cr0, %eax
\tor $0x80000000, %eax
\tmov %eax, %cr0
\t/* Still 32-bit code until %cs holds the 64-bit code segment: the far jump loads it. */
\tlgdt gdt64_ptr
\tljmp $0x08, $long_mode

\t/* No long mode: send the line over COM1 (0x3f8). Bit 5 of 0x3fd says the port takes a byte, */
\t/* lodsb reads the next one from (%esi), and the zero byte after the line ends the loop. */
\t/* %esi is free here: this path never reaches kmain. */
no_long_mode:
\tmov $no_long_mode_text, %esi
2:\tmov $0x3fd, %edx
3:\tinb %dx, %al
\ttest $0x20, %al
\tjz 3b
\tlodsb
\tmov $0x3f8, %edx
\toutb %al, %dx
\tcmpb $0, (%esi)
\tjne 2b
\t/* Leave QEMU with status 251 (0x7d at the debug-exit port), then halt. */
\tmov $0x7d, %eax
\tmov $0xf4, %edx
\toutl %eax, %dx
4:\tcli
\thlt
\tjmp 4b

.code64
long_mode:
\t/* 64-bit code. The data segment registers still hold selectors of the loader: load ours. */
\tmov $0x10, %ax
\tmov %ax, %ds
\tmov %ax, %es
\tmov %ax, %ss
\tmov %ax, %fs
\tmov %ax, %gs
\t/* All 64 bits of the stack pointer. stack_top is a multiple of 16, as the ABI asks at a call. */
\tmov $stack_top, %rsp
\t/* kmain(magic, info) reads %edi and %esi. A move to a 32-bit register clears the upper half */
\t/* of the 64-bit one, also from %esi to itself. */
\tmov %ebp, %edi
\tmov %esi, %esi
\tcall kmain
\t/* kmain returned: leave QEMU with status 255 (0x7f at the debug-exit port), then halt. */
\tmov $0x7f, %eax
\tmov $0xf4, %edx
\toutl %eax, %dx
5:\tcli
\thlt
\tjmp 5b

.section .note.GNU-stack, "", @progbits
`;

/**
 * Relative path and body of each hardware file written for a 64-bit kernel workspace: the files of
 * the 32-bit one, same paths and same order, with the entry code replaced. The linker script and
 * the headers are shared, so a header added to KERNEL_ARCH_FILES is carried over.
 */
export const KERNEL64_ARCH_FILES: readonly (readonly [string, string])[] =
  KERNEL_ARCH_FILES.map(([path, text]): readonly [string, string] => [
    path,
    path === "arch/boot.S" ? BOOT64_S : text,
  ]);
