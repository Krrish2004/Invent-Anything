import { describe, expect, it } from "vitest";
import { hardwareLineSkipper } from "./inventionMutantHardware.js";
import { generateMutants } from "./inventionMutants.js";

/** The lines of a C file that get at least one mutant, in order. */
const mutated = (...rows: string[]): number[] => [
  ...new Set(
    generateMutants(rows.join("\n"), 1000, "arch/x.c").map((m) => m.line),
  ),
];

describe("inline asm in C", () => {
  it("starts no skip at a comment that holds the word asm", () => {
    expect(
      mutated(
        "/* done in asm */",
        "int f(int a) {",
        "  if (a == 1) return 2;",
        "  return a == 3; // set by the asm stub",
        "}",
      ),
    ).toEqual([3, 4]);
  });

  it("does not end a statement at a semicolon inside its template string", () => {
    expect(
      mutated(
        "void f(int v) {",
        '  asm volatile("mov %0, %%eax\\n"',
        '               "cli; hlt"',
        '               : : "r"(v + 1));',
        "  if (v == 1) v = 2;",
        "}",
      ),
    ).toEqual([5]);
  });

  it("does not carry a statement out of a macro body that leaves the semicolon to its use", () => {
    expect(
      mutated(
        "#define cpu_relax() \\",
        '  __asm__ volatile("pause")',
        "int f(int a) {",
        "  return a > 1;",
        "}",
      ),
    ).toEqual([4]);
  });
});

describe("volatile names in C", () => {
  it("skips the declaration of a volatile pointer and every line that uses it", () => {
    expect(
      mutated(
        "static volatile uint16_t *const vga = (uint16_t *)0xB8000;",
        "void put(int pos, int c) {",
        "  vga[pos] = c == 1;",
        "  if (pos == 2) pos = 0;",
        "}",
      ),
    ).toEqual([4]);
  });

  it("skips a use of a volatile struct field through a pointer", () => {
    expect(
      mutated(
        "struct dev {",
        "  volatile uint32_t status;",
        "  uint32_t ready;",
        "};",
        "int poll(struct dev *dev) {",
        "  if (dev->status == 1) return 1;",
        "  return dev->ready == 2;",
        "}",
      ),
    ).toEqual([7]);
  });

  it("skips a use of a volatile pointer parameter, one name for each keyword", () => {
    expect(
      mutated(
        "void copy(volatile u8 *dst, volatile u8 *src, int n) {",
        "  if (dst[0] == 1) n = 2;",
        "  if (src[0] == 1) n = 2;",
        "  if (n == 3) n = 0;",
        "}",
      ),
    ).toEqual([4]);
  });

  it("finds the name of a declaration that breaks over two lines", () => {
    expect(
      mutated(
        "static volatile uint32_t",
        "    *const lapic = (void *)0xFEE00000;",
        "int id(int n) {",
        "  if (n == 2) n = 0;",
        "  return lapic[8] == n;",
        "}",
      ),
    ).toEqual([4]);
  });

  it("takes no name from a cast, and leaves later plain lines mutable", () => {
    expect(
      mutated(
        "void f(unsigned a, unsigned b, unsigned v) {",
        "  *(volatile unsigned *)0xb8000 = v;",
        "  unsigned c = v == 1;",
        "  if (a == b) c = 2;",
        "}",
      ),
    ).toEqual([3, 4]);
  });

  it("skips a line that holds the keyword itself, in the middle of a statement", () => {
    expect(
      mutated(
        "int ready(unsigned base) {",
        "  int r = *(volatile unsigned *)base == 1;",
        "  return r == 2;",
        "}",
      ),
    ).toEqual([3]);
  });

  it("takes no type word and no _t type name for a name", () => {
    const skip = hardwareLineSkipper(
      [
        "n = sizeof(volatile uint32_t) + sizeof(volatile unsigned);",
        "v = *(volatile u32 *)base;",
      ].join("\n"),
    );
    expect(skip("uint32_t x = a == b;")).toBe(false);
    expect(skip("unsigned y = base == u32;")).toBe(false);
    expect(skip("n = v == 1;")).toBe(false);
  });

  it("reads neither the keyword nor a name out of a comment", () => {
    expect(
      mutated(
        "int limit = 4; /* volatile is not needed here */",
        "/* volatile int ticks; */",
        "int g(int ticks) {",
        "  return ticks == limit;",
        "}",
      ),
    ).toEqual([1, 4]);
  });

  it("matches a name as a whole word only", () => {
    const skip = hardwareLineSkipper("volatile int ticks;");
    expect(skip("if (ticks == 1) return;")).toBe(true);
    expect(skip("if (ticks_per_second == 1) return;")).toBe(false);
    expect(skip("if (old_ticks == 1) return;")).toBe(false);
  });
});

describe("volatile macros in C", () => {
  it("skips every use of a macro defined with a volatile cast", () => {
    expect(
      mutated(
        "#define VGA ((volatile unsigned short *)0xB8000)",
        "#define REG32(a) (*(volatile unsigned *)(a))",
        "void put(int pos, int c) {",
        "  VGA[pos] = c == 1;",
        "  REG32(pos) = c == 2;",
        "  if (pos == 3) pos = 0;",
        "}",
      ),
    ).toEqual([6]);
  });

  it("reads a macro body on a continuation row, and stops at the end of the directive", () => {
    expect(
      mutated(
        "#define REG32(a) \\",
        "  (*(volatile unsigned *)(a))",
        "#define LIMIT 4",
        "static volatile int ticks;",
        "int set(int pos, int c) {",
        "  REG32(pos) = c == 2;",
        "  return pos == LIMIT;",
        "}",
      ),
    ).toEqual([7]);
  });

  it("takes a macro name as a whole word, and none from a define without the keyword", () => {
    const skip = hardwareLineSkipper(
      "#define REG(a) (*(volatile u32 *)(a))\n#define MAX_REG 8",
    );
    expect(skip("REG(4) = v == 1;")).toBe(true);
    expect(skip("if (n == MAX_REG) return;")).toBe(false);
    expect(skip("if (REGS == 1) return;")).toBe(false);
  });
});

describe("hardware helpers in C", () => {
  const HELPERS = [
    ..."outb inb outw inw outl inl".split(" "),
    ..."insb insw insl outsb outsw outsl".split(" "),
    ..."io_wait rdmsr wrmsr frame_request".split(" "),
    ...[8, 16, 32, 64].flatMap((bits) => [
      `mmio_read${bits}`,
      `mmio_write${bits}`,
    ]),
  ];

  it("skips a call of one helper of each family and mutates a look-alike", () => {
    expect(
      mutated(
        "void g(int a, int b) {",
        "  outw(0x1f0, a == b);",
        "  insw(0x1f0, buf, a == 1);",
        "  io_wait();",
        "  x = rdmsr(0x1b) == 1;",
        "  mmio_write32(base + 4, a == b);",
        "  y = mmio_read64(base) == 2;",
        "  n = inbox(a) == 1;",
        "}",
      ),
    ).toEqual([8]);
  });

  it("knows the hardware helpers and frame request by name", () => {
    const skip = hardwareLineSkipper("");
    for (const name of HELPERS)
      expect(skip(`x = ${name}(port) == 1;`), name).toBe(true);
    expect(skip("x = my_outb(port) == 1;")).toBe(false);
    expect(skip("x = mmio_read24(port) == 1;")).toBe(false);
    expect(skip('x = my_frame_request("shot") == 1;')).toBe(false);
    expect(skip("x = outb == 1;")).toBe(false);
  });
});
