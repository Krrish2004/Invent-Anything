import { describe, expect, it } from "vitest";

import {
  declaratorsOf,
  functionHead,
  functionTypedef,
} from "./inventionCHeaderDeclarator.js";

describe("declaratorsOf a whole declaration", () => {
  it("separates the type from the name", () => {
    expect(declaratorsOf(null, "__le32 type")).toEqual([
      { type: "__le32", name: "type" },
    ]);
    expect(declaratorsOf(null, "unsigned long long big")).toEqual([
      { type: "unsigned long long", name: "big" },
    ]);
    expect(declaratorsOf(null, "struct virtio_gpu_rect r")).toEqual([
      { type: "struct virtio_gpu_rect", name: "r" },
    ]);
  });

  it("keeps array brackets as written", () => {
    expect(declaratorsOf(null, "__u8 padding[3]")).toEqual([
      { type: "__u8", name: "padding", array: "[3]" },
    ]);
    expect(declaratorsOf(null, "__u8 capset_data[]")).toEqual([
      { type: "__u8", name: "capset_data", array: "[]" },
    ]);
    expect(declaratorsOf(null, "__le32 m[4][4]")).toEqual([
      { type: "__le32", name: "m", array: "[4][4]" },
    ]);
    expect(declaratorsOf(null, "__le64 caps[MAX(A, B)]")).toEqual([
      { type: "__le64", name: "caps", array: "[MAX(A, B)]" },
    ]);
  });

  it("gives one declarator per name, each with its own stars", () => {
    expect(declaratorsOf(null, "__le32 x, y, z")).toEqual([
      { type: "__le32", name: "x" },
      { type: "__le32", name: "y" },
      { type: "__le32", name: "z" },
    ]);
    expect(declaratorsOf(null, "char *a, **b, c[2]")).toEqual([
      { type: "char *", name: "a" },
      { type: "char **", name: "b" },
      { type: "char", name: "c", array: "[2]" },
    ]);
  });

  it("keeps pointer stars and qualifiers in the type", () => {
    expect(declaratorsOf(null, "struct node *next")).toEqual([
      { type: "struct node *", name: "next" },
    ]);
    expect(declaratorsOf(null, "const char *const label")).toEqual([
      { type: "const char *const", name: "label" },
    ]);
    expect(declaratorsOf(null, "vring_desc_t *desc")).toEqual([
      { type: "vring_desc_t *", name: "desc" },
    ]);
  });

  it("reads the width of a bit-field, with or without a name", () => {
    expect(declaratorsOf(null, "__u32 mode : 3")).toEqual([
      { type: "__u32", name: "mode", bits: "3" },
    ]);
    expect(declaratorsOf(null, "__u8 a:4, b:4")).toEqual([
      { type: "__u8", name: "a", bits: "4" },
      { type: "__u8", name: "b", bits: "4" },
    ]);
    expect(declaratorsOf(null, "unsigned int : 4")).toEqual([
      { type: "unsigned int", name: "", bits: "4" },
    ]);
    expect(declaratorsOf(null, "__u32 : 8")).toEqual([
      { type: "__u32", name: "", bits: "8" },
    ]);
  });

  it("gives nothing for a declaration that only names a tag", () => {
    expect(declaratorsOf(null, "struct node")).toEqual([]);
    expect(declaratorsOf(null, "enum color")).toEqual([]);
  });

  it("does not split what it cannot read", () => {
    const whole = [
      "void (*handler)(int irq, void *data)",
      "__u64 x __attribute__((aligned(8)))",
      "int a, (*b)(void)",
      "int a, const b",
      "unsigned int : 4, b : 2",
      "FOO",
      "",
      `int ${"x".repeat(3000)}`,
    ];
    for (const text of whole)
      expect(declaratorsOf(null, text), text).toBeUndefined();
  });
});

describe("declaratorsOf with a base type", () => {
  it("gives the base to every declarator", () => {
    expect(declaratorsOf("struct tag", "*p, q[2], r")).toEqual([
      { type: "struct tag *", name: "p" },
      { type: "struct tag", name: "q", array: "[2]" },
      { type: "struct tag", name: "r" },
    ]);
    expect(declaratorsOf("Point", "Point")).toEqual([
      { type: "Point", name: "Point" },
    ]);
  });

  it("refuses a text that holds more than declarators, or none", () => {
    expect(declaratorsOf("struct tag", "")).toBeUndefined();
    expect(declaratorsOf("struct tag", "const p")).toBeUndefined();
    expect(declaratorsOf("struct tag", "(*f)(void)")).toBeUndefined();
  });
});

describe("functionHead", () => {
  it("gives the head up to the parenthesis that closes the parameters", () => {
    const add = "int add(int a, int b)";
    expect(functionHead(add)).toBe(add);
    expect(functionHead("const char *name_of(\n  int id)")).toBe(
      "const char *name_of( int id)",
    );
    expect(functionHead("struct node *make(void)\n")).toBe(
      "struct node *make(void)",
    );
    const init =
      "static __inline__ void vring_init(struct vring *vr, unsigned int num,\n\t\t\tvoid *p)\n";
    expect(functionHead(init)).toBe(
      "static __inline__ void vring_init(struct vring *vr, unsigned int num, void *p)",
    );
  });

  it("leaves attributes out", () => {
    expect(functionHead("int f(void) __attribute__((noreturn))")).toBe(
      "int f(void)",
    );
    const inline = "static __attribute__((always_inline)) int g(int a)";
    expect(functionHead(inline)).toBe("static int g(int a)");
  });

  it("refuses declarations that are not functions", () => {
    const others = [
      "extern int counter",
      "int (*hook)(void)",
      "unsigned long (*p)(void)",
      "EXPORT_SYMBOL(x)",
      "static DEFINE_MUTEX(lock)",
      '_Static_assert(sizeof(int) == 4, "size")',
      "int x = f(1)",
      "int f(int a",
      "",
    ];
    for (const head of others) {
      expect(functionHead(head), head).toBeUndefined();
    }
  });
});

describe("functionTypedef", () => {
  it("takes the name inside a pointer declarator out of the text", () => {
    expect(functionTypedef("int (*binop)(int, int)")).toEqual({
      name: "binop",
      text: "int (*)(int, int)",
    });
    expect(functionTypedef("void (*handlers[4])(int)")).toEqual({
      name: "handlers",
      text: "void (*[4])(int)",
    });
  });

  it("takes the name before the parameters of a function type", () => {
    expect(functionTypedef("void fn_t(int)")).toEqual({
      name: "fn_t",
      text: "void (int)",
    });
  });

  it("refuses a text without parentheses, and one that is too long", () => {
    expect(functionTypedef("int plain")).toBeUndefined();
    expect(functionTypedef(`int (*f)(${"x".repeat(3000)})`)).toBeUndefined();
  });
});
