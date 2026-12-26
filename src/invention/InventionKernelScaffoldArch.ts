/** Calls kmain(magic, info) on a 16 KiB stack; a kmain that returns ends QEMU with status 255. */
const BOOT_S = `/* Multiboot v1 header: page-aligned modules and memory information (flags 0x3). */
.set MAGIC, 0x1BADB002
.set FLAGS, 0x3
.set CHECKSUM, -(MAGIC + FLAGS)

.section .multiboot, "a", @progbits
.align 4
.long MAGIC
.long FLAGS
.long CHECKSUM

.section .bss
.align 16
stack_bottom:
.skip 16384
stack_top:

.section .text
.global _start
.type _start, @function
_start:
\tmov $stack_top, %esp
\tcld
\t/* kmain(magic, info): %eax is 0x2BADB002, %ebx the address of the multiboot information. */
\tsub $8, %esp
\tpush %ebx
\tpush %eax
\tcall kmain
\t/* kmain returned: leave QEMU with status 255 (0x7f at the debug-exit port), then halt. */
\tmov $0x7f, %eax
\tmov $0xf4, %edx
\toutl %eax, %dx
1:\tcli
\thlt
\tjmp 1b

.section .note.GNU-stack, "", @progbits
`;

/** Loads at 1 MiB with the multiboot header first, and marks where the kernel starts and ends. */
const LINKER_LD = `ENTRY(_start)
SECTIONS
{
  . = 1M;
  kernel_start = .;
  .text : ALIGN(4K) { KEEP(*(.multiboot)) *(.text .text.*) }
  .rodata : ALIGN(4K) { *(.rodata .rodata.*) }
  .data : ALIGN(4K) { *(.data .data.*) }
  .bss : ALIGN(4K) { *(COMMON) *(.bss .bss.*) }
  kernel_end = .;
  /DISCARD/ : { *(.eh_frame*) *(.note*) *(.comment) }
}
`;

/** The six port helpers; the mutation check knows them by these names. */
const IO_H = `#ifndef ARCH_IO_H
#define ARCH_IO_H

static inline void outb(unsigned short port, unsigned char v) {
  __asm__ volatile("outb %0, %1" : : "a"(v), "Nd"(port));
}

static inline unsigned char inb(unsigned short port) {
  unsigned char v;
  __asm__ volatile("inb %1, %0" : "=a"(v) : "Nd"(port));
  return v;
}

static inline void outw(unsigned short port, unsigned short v) {
  __asm__ volatile("outw %0, %1" : : "a"(v), "Nd"(port));
}

static inline unsigned short inw(unsigned short port) {
  unsigned short v;
  __asm__ volatile("inw %1, %0" : "=a"(v) : "Nd"(port));
  return v;
}

static inline void outl(unsigned short port, unsigned int v) {
  __asm__ volatile("outl %0, %1" : : "a"(v), "Nd"(port));
}

static inline unsigned int inl(unsigned short port) {
  unsigned int v;
  __asm__ volatile("inl %1, %0" : "=a"(v) : "Nd"(port));
  return v;
}

#endif
`;

/** Ends a run; the code is clamped so that only qemu_exit(0) can give the success status. */
const QEMU_EXIT_H = `#ifndef ARCH_QEMU_EXIT_H
#define ARCH_QEMU_EXIT_H

#include "io.h"

/* QEMU (isa-debug-exit at 0xf4) exits with status (code << 1) | 1, so qemu_exit(0) gives 1, the
   status make boot takes as success. A code above 126 counts as 126: no failure can wrap to 1. */
static inline __attribute__((noreturn)) void qemu_exit(unsigned int code) {
  outl(0xf4, code > 0x7e ? 0x7e : code);
  for (;;) __asm__ volatile("cli; hlt");
}

#endif
`;

/** Asks the boot run to check the display, over COM1 as it is: the header sets up nothing on the UART. */
const FRAME_H = `#ifndef ARCH_FRAME_H
#define ARCH_FRAME_H

#include "io.h"

/* Writes one byte to COM1 (port 0x3f8) once bit 5 of port 0x3fd says the port can take it. */
static inline void frame_request_byte(char c) {
  while ((inb(0x3fd) & 0x20) == 0) {
  }
  outb(0x3f8, (unsigned char)c);
}

/* Asks the boot run to check the display: writes the line FRAME <name> to COM1, then waits until a
   byte has come in (bit 0 of port 0x3fd) and reads it from port 0x3f8. The boot run sends that byte
   once it has taken the picture, so draw before the call and go on after it. The request must be a
   serial line of its own: end the line you were printing first. The name is 1 to 64 letters,
   digits, _ and -, and each name is asked for once per boot. Nothing is set up on the UART and
   nothing limits the wait: when nobody answers, the run ends at BOOT_TIMEOUT and make boot names
   the frame. Keep serial receive interrupts off in a kernel that calls this. */
static inline void frame_request(const char *name) {
  const char *p;
  for (p = "FRAME "; *p; p++) {
    frame_request_byte(*p);
  }
  for (p = name; *p; p++) {
    frame_request_byte(*p);
  }
  frame_request_byte('\\n');
  while ((inb(0x3fd) & 0x01) == 0) {
  }
  (void)inb(0x3f8);
}

#endif
`;

/** The six helpers for device memory; the mutation check knows them by these names. */
const MMIO_H = `#ifndef ARCH_MMIO_H
#define ARCH_MMIO_H

#include <stdint.h>

/* Device memory (memory-mapped registers). Each helper is one read or one write of exactly its
   width at addr, an address given as an integer, through a volatile pointer: the compiler keeps
   every call, and keeps them in order. */
static inline uint8_t mmio_read8(uintptr_t addr) {
  return *(volatile uint8_t *)addr;
}

static inline uint16_t mmio_read16(uintptr_t addr) {
  return *(volatile uint16_t *)addr;
}

static inline uint32_t mmio_read32(uintptr_t addr) {
  return *(volatile uint32_t *)addr;
}

static inline void mmio_write8(uintptr_t addr, uint8_t v) {
  *(volatile uint8_t *)addr = v;
}

static inline void mmio_write16(uintptr_t addr, uint16_t v) {
  *(volatile uint16_t *)addr = v;
}

static inline void mmio_write32(uintptr_t addr, uint32_t v) {
  *(volatile uint32_t *)addr = v;
}

#endif
`;

/**
 * Relative path and body of each hardware file written for a kernel workspace. No leaf owns them,
 * so a builder cannot change them: what a kernel needs from the entry code and the linker script
 * has to be here. The Makefile that builds them is in InventionKernelScaffold.ts.
 */
export const KERNEL_ARCH_FILES: readonly (readonly [string, string])[] = [
  ["arch/boot.S", BOOT_S],
  ["arch/linker.ld", LINKER_LD],
  ["arch/io.h", IO_H],
  ["arch/qemu_exit.h", QEMU_EXIT_H],
  ["arch/frame.h", FRAME_H],
  ["arch/mmio.h", MMIO_H],
];
