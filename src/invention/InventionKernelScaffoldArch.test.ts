import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { hardwareLineSkipper } from "../domain/invention/inventionMutantHardware.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_ARCH_FILES } from "./InventionKernelScaffoldArch.js";

const body = (path: string): string => {
  const found = KERNEL_ARCH_FILES.find(([name]) => name === path);
  if (found === undefined) throw new Error(`no ${path} in the arch files`);
  return found[1];
};

describe("kernel arch files", () => {
  it("lists the entry, the linker script and the four headers, in that order", () => {
    expect(KERNEL_ARCH_FILES.map(([path]) => path)).toEqual([
      "arch/boot.S",
      "arch/linker.ld",
      "arch/io.h",
      "arch/qemu_exit.h",
      "arch/frame.h",
      "arch/mmio.h",
    ]);
    for (const [, text] of KERNEL_ARCH_FILES)
      expect(text.endsWith("\n")).toBe(true);
  });

  it("asks the loader for memory information in an allocated multiboot section", () => {
    const boot = body("arch/boot.S");
    expect(boot).toContain(".set MAGIC, 0x1BADB002\n");
    expect(boot).toContain(".set FLAGS, 0x3\n");
    expect(boot).toContain(".set CHECKSUM, -(MAGIC + FLAGS)\n");
    expect(boot).toContain('\n.section .multiboot, "a", @progbits\n');
    expect(boot).toContain('\n.section .note.GNU-stack, "", @progbits\n');
  });

  it("passes the multiboot magic and information address to kmain, magic first", () => {
    const boot = body("arch/boot.S");
    expect(boot).toContain(
      "\tmov $stack_top, %esp\n\tcld\n\t/* kmain(magic, info)",
    );
    expect(boot).toContain(
      "\tsub $8, %esp\n\tpush %ebx\n\tpush %eax\n\tcall kmain\n",
    );
  });

  it("writes 0x7f to the debug-exit port when kmain returns, then halts", () => {
    const boot = body("arch/boot.S");
    const afterCall = boot.slice(boot.indexOf("\tcall kmain\n"));
    expect(afterCall).toContain(
      "\tmov $0x7f, %eax\n\tmov $0xf4, %edx\n\toutl %eax, %dx\n1:\tcli\n\thlt\n\tjmp 1b\n",
    );
  });

  it("marks the kernel's start and end and keeps the multiboot header first", () => {
    const script = body("arch/linker.ld");
    expect(script).toContain("  . = 1M;\n  kernel_start = .;\n  .text :");
    expect(script).toContain("{ KEEP(*(.multiboot)) *(.text .text.*) }");
    expect(script).toContain("*(.bss .bss.*) }\n  kernel_end = .;\n");
    expect(script).toContain(
      "/DISCARD/ : { *(.eh_frame*) *(.note*) *(.comment) }",
    );
  });

  it("gives all six port helpers under the guard ARCH_IO_H", () => {
    const io = body("arch/io.h");
    expect(io.startsWith("#ifndef ARCH_IO_H\n#define ARCH_IO_H\n")).toBe(true);
    for (const helper of [
      "static inline void outb(unsigned short port, unsigned char v)",
      "static inline unsigned char inb(unsigned short port)",
      "static inline void outw(unsigned short port, unsigned short v)",
      "static inline unsigned short inw(unsigned short port)",
      "static inline void outl(unsigned short port, unsigned int v)",
      "static inline unsigned int inl(unsigned short port)",
    ])
      expect(io).toContain(`${helper} {\n`);
    for (const instruction of ["outb", "inb", "outw", "inw", "outl", "inl"])
      expect(io).toContain(`__asm__ volatile("${instruction} %`);
  });

  it("clamps the exit code and never returns from qemu_exit", () => {
    const exit = body("arch/qemu_exit.h");
    expect(
      exit.startsWith("#ifndef ARCH_QEMU_EXIT_H\n#define ARCH_QEMU_EXIT_H\n"),
    ).toBe(true);
    expect(exit).toContain('#include "io.h"\n');
    expect(exit).toContain(
      "static inline __attribute__((noreturn)) void qemu_exit(unsigned int code) {",
    );
    expect(exit).toContain("outl(0xf4, code > 0x7e ? 0x7e : code);");
  });
});

/** The name of the include guard that opens and closes a header, or undefined. */
const guardOf = (text: string): string | undefined =>
  /^#ifndef (\w+)\n#define \1\n\n.*\n\n#endif\n$/su.exec(text)?.[1];

const PORT_ACCESS = /\b((?:in|out)[bwl])\((\w+)/gu;

/** Every port access of a C text, in order: the helper and the port as written. */
const portAccesses = (text: string): string[] =>
  Array.from(text.matchAll(PORT_ACCESS), (call) => call.slice(1).join(" "));

describe("kernel helper headers", () => {
  const frame = body("arch/frame.h");
  const mmio = body("arch/mmio.h");

  it("puts every header under a guard of its own", () => {
    const headers = KERNEL_ARCH_FILES.filter(([path]) => path.endsWith(".h"));
    expect(headers.map(([, text]) => guardOf(text))).toEqual([
      "ARCH_IO_H",
      "ARCH_QEMU_EXIT_H",
      "ARCH_FRAME_H",
      "ARCH_MMIO_H",
    ]);
  });

  it("writes each byte of a frame request only once COM1 can take it", () => {
    expect(frame).toContain('\n#include "io.h"\n');
    expect(frame).toContain(
      "static inline void frame_request_byte(char c) {\n  while ((inb(0x3fd) & 0x20) == 0) {\n  }\n  outb(0x3f8, (unsigned char)c);\n}\n",
    );
  });

  it("writes FRAME, a space, the name and a newline, then waits for one byte and reads it", () => {
    const start = frame.indexOf(
      "static inline void frame_request(const char *name) {\n",
    );
    expect(start).toBeGreaterThan(0);
    const request = frame.slice(start);
    const steps = [
      'for (p = "FRAME "; *p; p++) {\n    frame_request_byte(*p);\n  }\n',
      "for (p = name; *p; p++) {\n    frame_request_byte(*p);\n  }\n",
      "frame_request_byte('\\n');\n",
      "while ((inb(0x3fd) & 0x01) == 0) {\n  }\n",
      "(void)inb(0x3f8);\n}\n",
    ];
    const places = steps.map((step) => request.indexOf(step));
    expect(places.every((place) => place > 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("touches the data and the line status port of COM1 and no UART setup port", () => {
    expect(portAccesses(frame)).toEqual([
      "inb 0x3fd",
      "outb 0x3f8",
      "inb 0x3fd",
      "inb 0x3f8",
    ]);
    expect(frame).not.toMatch(/0x3f[9a-c]/iu);
  });

  it("gives the six memory helpers, each one access through a volatile pointer of its width", () => {
    expect(mmio).toContain("\n#include <stdint.h>\n");
    for (const helper of [
      "static inline uint8_t mmio_read8(uintptr_t addr)",
      "static inline uint16_t mmio_read16(uintptr_t addr)",
      "static inline uint32_t mmio_read32(uintptr_t addr)",
      "static inline void mmio_write8(uintptr_t addr, uint8_t v)",
      "static inline void mmio_write16(uintptr_t addr, uint16_t v)",
      "static inline void mmio_write32(uintptr_t addr, uint32_t v)",
    ])
      expect(mmio).toContain(`${helper} {\n`);
    for (const bits of [8, 16, 32]) {
      expect(mmio).toContain(
        `mmio_read${bits}(uintptr_t addr) {\n  return *(volatile uint${bits}_t *)addr;\n}\n`,
      );
      expect(mmio).toContain(
        `mmio_write${bits}(uintptr_t addr, uint${bits}_t v) {\n  *(volatile uint${bits}_t *)addr = v;\n}\n`,
      );
    }
    expect(mmio.match(/\*\(volatile uint\d+_t \*\)addr/gu)).toHaveLength(6);
  });

  it("names the memory helpers as the mutation check knows them", () => {
    const names = mmio.match(/\bmmio_\w+(?=\()/gu) ?? [];
    expect(names).toHaveLength(6);
    const skip = hardwareLineSkipper("");
    for (const name of names)
      expect(skip(`x = ${name}(base) == 1;`), name).toBe(true);
  });
});

/** The kernel's compiler flags that matter for a header; the whole compiler runs, on a source read from stdin. */
const KCFLAGS =
  "-std=gnu11 -ffreestanding -fno-stack-protector -fno-pic -O2 -Wall -Wextra -Werror -Iarch -S -o /dev/null -x c -";
const M32 = ["-m32"];
const M64 = ["-m64", "-mno-red-zone", "-mgeneral-regs-only"];

/** A function that calls every helper of the two headers; the address is a parameter, so no access is folded away. */
const USES_HELPERS = `#include "frame.h"
#include "mmio.h"
#include "qemu_exit.h"

void use_helpers(uintptr_t base) {
  mmio_write8(base, mmio_read8(base));
  mmio_write16(base + 2, mmio_read16(base + 2));
  mmio_write32(base + 4, mmio_read32(base + 4));
  frame_request("screen");
  qemu_exit(0);
}
`;

/** Runs a C compiler in `cwd`. The program is a parameter: knip takes a literal name for a package binary. */
const compile = (
  program: string,
  target: readonly string[],
  source: string,
  cwd: string,
) =>
  spawnSync(program, [...target, ...KCFLAGS.split(" ")], {
    cwd,
    input: source,
    encoding: "utf8",
  });

/** True when cc builds an empty program for the target with these flags, so only the headers can fail the real compile. */
const compiles = (target: readonly string[]): boolean =>
  compile("cc", target, "int probe;\n", ".").status === 0;

/** Writes the arch files into a new folder and compiles USES_HELPERS there: the exit status, then what cc printed. */
const compileHelpers = async (target: readonly string[]): Promise<string> => {
  const dir = await createTestTempDirectory("rea-kernel-arch-");
  await mkdir(join(dir, "arch"));
  for (const [path, text] of KERNEL_ARCH_FILES)
    await writeFile(join(dir, path), text);
  const done = compile("cc", target, USES_HELPERS, dir);
  return `status ${String(done.status)}\n${done.stderr}`;
};

describe("kernel helper headers under the compiler", () => {
  it.skipIf(!compiles(M32))(
    "compile for the 32-bit kernel with every warning an error (skipped without a cc that takes -m32)",
    async () => {
      expect(await compileHelpers(M32)).toBe("status 0\n");
    },
  );

  it.skipIf(!compiles(M64))(
    "compile for the 64-bit kernel with every warning an error (skipped without a cc that takes -m64 -mgeneral-regs-only)",
    async () => {
      expect(await compileHelpers(M64)).toBe("status 0\n");
    },
  );
});
