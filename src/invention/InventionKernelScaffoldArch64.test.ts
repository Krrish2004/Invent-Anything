import { describe, expect, it } from "vitest";

import { KERNEL_ARCH_FILES } from "./InventionKernelScaffoldArch.js";
import { KERNEL64_ARCH_FILES } from "./InventionKernelScaffoldArch64.js";

type ArchFiles = readonly (readonly [string, string])[];

const BOOT = "arch/boot.S";
/** A comment line: closed on the line it starts on, with no comment mark inside. */
const COMMENT = /^\t?\/\* (?:(?!\/\*|\*\/).)+ \*\/$/u;
const DIRECTIVE = /^\.[a-z0-9]+( \S.*)?$/u;
const LABEL = /^[a-z_][a-z0-9_]*:$/u;
/** An instruction line: a tab first, or a one-digit local label and a tab. */
const INSTRUCTION = /^(\d:)?\t[a-z]+( \S.*)?$/u;
/** A write of a value to the debug-exit port of QEMU. */
const EXIT =
  /\tmov \$(0x[0-9a-f]+), %eax\n\tmov \$0xf4, %edx\n\toutl %eax, %dx\n/gu;

const bootOf = (files: ArchFiles): string => {
  const found = files.find(([path]) => path === BOOT);
  if (found === undefined) throw new Error(`no ${BOOT} in the arch files`);
  return found[1];
};

/** The text without its comment lines, so that a probe holds whatever the comments say. */
const codeOf = (text: string): string => {
  const lines = text.split("\n").filter((line) => !COMMENT.test(line));
  return lines.join("\n");
};

/** The text from the first `start` up to the first `end` after it. */
const between = (text: string, start: string, end: string): string => {
  const from = text.indexOf(start);
  const to = from === -1 ? -1 : text.indexOf(end, from + start.length);
  const marks = JSON.stringify([start, end]);
  if (to === -1) throw new Error(`the text does not hold ${marks} in order`);
  return text.slice(from, to);
};

/** Expects every probe in the text, each after the end of the one before. */
const expectInOrder = (text: string, probes: readonly string[]): void => {
  let from = 0;
  for (const probe of probes) {
    const at = text.indexOf(probe, from);
    const where = `missing or out of order: ${JSON.stringify(probe)}`;
    expect(at, where).not.toBe(-1);
    from = at + probe.length;
  }
};

const boot64 = bootOf(KERNEL64_ARCH_FILES);
const boot32 = bootOf(KERNEL_ARCH_FILES);
const code64 = codeOf(boot64);
const code32 = codeOf(boot32);

describe("64-bit kernel arch files", () => {
  it("keeps the paths and the order of the 32-bit files", () => {
    const paths = KERNEL64_ARCH_FILES.map(([path]) => path);
    expect(paths).toEqual(KERNEL_ARCH_FILES.map(([path]) => path));
    expect(paths.filter((path) => path === BOOT)).toHaveLength(1);
  });

  it("replaces the entry code and no other body", () => {
    const others = (files: ArchFiles): ArchFiles =>
      files.filter(([path]) => path !== BOOT);
    expect(others(KERNEL64_ARCH_FILES)).toEqual(others(KERNEL_ARCH_FILES));
    expect(others(KERNEL64_ARCH_FILES)).toHaveLength(
      KERNEL_ARCH_FILES.length - 1,
    );
    expect(boot64).not.toBe(boot32);
    expect(boot32).not.toContain(".code64");
  });

  it("keeps the multiboot header and its section of the 32-bit entry", () => {
    const header = between(code64, ".set MAGIC,", ".section .bss");
    expect(header).toBe(between(code32, ".set MAGIC,", ".section .bss"));
    for (const line of [
      ".set MAGIC, 0x1BADB002",
      ".set FLAGS, 0x3",
      ".set CHECKSUM, -(MAGIC + FLAGS)",
      '.section .multiboot, "a", @progbits',
      ".align 4",
      ".long MAGIC",
      ".long FLAGS",
      ".long CHECKSUM",
    ])
      expect(header.split("\n")).toContain(line);
  });

  it("keeps the 16 KiB stack and the stack note of the 32-bit entry", () => {
    const stack = ".align 16\nstack_bottom:\n.skip 16384\nstack_top:\n";
    const note = '\n.section .note.GNU-stack, "", @progbits\n';
    for (const text of [boot64, boot32]) {
      expect(text).toContain(stack);
      expect(text.endsWith(note)).toBe(true);
    }
  });

  it("holds no mark that cpp, the assembler or the template would misread", () => {
    for (const mark of ["#", "//", "${", "'", "`", "\r"])
      expect(boot64).not.toContain(mark);
  });

  it("gives every line a known shape, instructions after a tab, and ends with a newline", () => {
    expect(boot64.endsWith("\n")).toBe(true);
    const shapes = [COMMENT, DIRECTIVE, LABEL, INSTRUCTION];
    for (const line of boot64.split("\n")) {
      if (line === "") continue;
      const known = shapes.some((shape) => shape.test(line));
      expect(known, `unknown shape: ${JSON.stringify(line)}`).toBe(true);
      expect(line).toBe(line.trimEnd());
    }
  });
});

describe("64-bit kernel entry code", () => {
  it("reserves three page tables of one page each, then the stack", () => {
    expect(code64).toContain(
      ".section .bss\n.align 4096\npml4:\n.skip 4096\npdpt:\n.skip 4096\npd:\n.skip 4096\n.align 16\nstack_bottom:\n",
    );
  });

  it("has a null, a 64-bit code and a data entry in its GDT, then the 6-byte pointer", () => {
    expect(code64).toContain(
      ".section .rodata\n.align 8\ngdt64:\n.quad 0\n.quad 0x00AF9A000000FFFF\n.quad 0x00CF92000000FFFF\ngdt64_ptr:\n.word gdt64_ptr - gdt64 - 1\n.long gdt64\n",
    );
  });

  it("assembles _start as 32-bit code and long_mode as 64-bit code", () => {
    const lines = code64.split("\n");
    expect(lines.filter((line) => line === ".code32")).toHaveLength(1);
    expect(lines.filter((line) => line === ".code64")).toHaveLength(1);
    expectInOrder(code64, [
      "\n.section .text\n.code32\n.global _start\n.type _start, @function\n_start:\n",
      "\tljmp $0x08, $long_mode\n",
      "\nno_long_mode:\n",
      "\n.code64\nlong_mode:\n",
      "\tcall kmain\n",
    ]);
    const before = between(code64, "\n.code32\n", "\n.code64\n");
    expect(before).not.toMatch(/%r[a-z0-9]/u);
    expect(before).not.toContain("kmain");
  });

  it("holds 72 instructions, so nothing stands between the pinned groups", () => {
    const lines = code64.split("\n");
    expect(lines.filter((line) => INSTRUCTION.test(line))).toHaveLength(72);
  });

  it("saves the magic and the information address before the first cpuid", () => {
    expect(code64).toContain(
      "_start:\n\tcld\n\tmov $stack_top, %esp\n\tmov %eax, %ebp\n\tmov %ebx, %esi\n\tmov $0x80000000, %eax\n\tcpuid\n",
    );
    const kept = between(
      code64,
      "\tmov $0x80000000, %eax\n",
      "\nno_long_mode:\n",
    );
    expect(kept).not.toMatch(/%ebp|%esi|%ebx/u);
  });

  it("needs both cpuid leaves and bit 29 for long mode", () => {
    expect(code64).toContain(
      "\tmov $0x80000000, %eax\n\tcpuid\n\tcmp $0x80000001, %eax\n\tjb no_long_mode\n\tmov $0x80000001, %eax\n\tcpuid\n\tbt $29, %edx\n\tjnc no_long_mode\n",
    );
  });

  it("clears the three tables, then maps the first GiB with 2 MiB pages", () => {
    expectInOrder(code64, [
      "\tjnc no_long_mode\n\tmov $pml4, %edi\n\txor %eax, %eax\n\tmov $3072, %ecx\n\trep stosl\n",
      "\tmovl $pdpt + 3, pml4\n\tmovl $pd + 3, pdpt\n",
      "\txor %ecx, %ecx\n1:\tmov %ecx, %eax\n\tshl $21, %eax\n\tor $0x83, %eax\n\tmov %eax, pd(,%ecx,8)\n\tinc %ecx\n\tcmp $512, %ecx\n\tjne 1b\n",
    ]);
  });

  it("sets cr3, PAE, LME and paging in that order, then loads the GDT and jumps far", () => {
    expectInOrder(code64, [
      "\tjne 1b\n",
      "\tmov $pml4, %eax\n\tmov %eax, %cr3\n",
      "\tmov %cr4, %eax\n\tor $0x20, %eax\n\tmov %eax, %cr4\n",
      "\tmov $0xC0000080, %ecx\n\trdmsr\n\tor $0x100, %eax\n\twrmsr\n",
      "\tmov %cr0, %eax\n\tor $0x80000000, %eax\n\tmov %eax, %cr0\n",
      "\tlgdt gdt64_ptr\n\tljmp $0x08, $long_mode\n",
    ]);
    const writes = code64.match(/, %cr\d\n/gu);
    expect(writes).toEqual([", %cr3\n", ", %cr4\n", ", %cr0\n"]);
  });

  it("loads the five data segment registers and the stack, then calls kmain(magic, info)", () => {
    expect(code64).toContain(
      "\n.code64\nlong_mode:\n\tmov $0x10, %ax\n\tmov %ax, %ds\n\tmov %ax, %es\n\tmov %ax, %ss\n\tmov %ax, %fs\n\tmov %ax, %gs\n\tmov $stack_top, %rsp\n\tmov %ebp, %edi\n\tmov %esi, %esi\n\tcall kmain\n",
    );
  });

  it("writes 0x7f to the debug-exit port when kmain returns, then halts", () => {
    const afterCall = code64.slice(code64.indexOf("\tcall kmain\n"));
    expect(afterCall).toBe(
      '\tcall kmain\n\tmov $0x7f, %eax\n\tmov $0xf4, %edx\n\toutl %eax, %dx\n5:\tcli\n\thlt\n\tjmp 5b\n\n.section .note.GNU-stack, "", @progbits\n',
    );
  });

  it("prints its line over COM1 and writes 0x7d to the debug-exit port without long mode", () => {
    expect(code64).toContain(
      'no_long_mode_text:\n.asciz "boot: no long mode\\n"\n',
    );
    expect(code64).toContain(
      "\nno_long_mode:\n\tmov $no_long_mode_text, %esi\n2:\tmov $0x3fd, %edx\n3:\tinb %dx, %al\n\ttest $0x20, %al\n\tjz 3b\n\tlodsb\n\tmov $0x3f8, %edx\n\toutb %al, %dx\n\tcmpb $0, (%esi)\n\tjne 2b\n\tmov $0x7d, %eax\n\tmov $0xf4, %edx\n\toutl %eax, %dx\n4:\tcli\n\thlt\n\tjmp 4b\n\n.code64\n",
    );
  });

  it("leaves QEMU with status 251 without long mode and 255 after kmain", () => {
    const codes = [...code64.matchAll(EXIT)].map((hit) => Number(hit[1]));
    expect(codes).toEqual([0x7d, 0x7f]);
    expect(codes.map((code) => (code << 1) | 1)).toEqual([251, 255]);
  });
});
