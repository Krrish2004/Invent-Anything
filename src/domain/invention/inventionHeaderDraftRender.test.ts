import { describe, expect, it } from "vitest";

import { extractCHeader } from "./inventionCHeader.js";
import {
  renderEnum,
  renderMacro,
  renderStruct,
  renderTypedef,
} from "./inventionHeaderDraftRender.js";

/** A header text from its lines. */
const header = (...lines: string[]): string => `${lines.join("\n")}\n`;

describe("renderMacro", () => {
  it("writes each #define with its value and the header's comment", () => {
    const text = header(
      "#define DEMO_F_VIRGL               0",
      "#define DEMO_COMMAND\t\t0x04\t/* 16 bits */",
      "#define DEMO_FLAG_FENCE         (1 << 0)",
      "#define DEMO_CAP_VER(caps, shift)\t(((caps) >> (shift)) & 0xf) /* version */",
      "#define DEMO_MEM_MASK\t(~0x0fUL)",
      "#define DEMO_REGS_H",
    );
    expect(extractCHeader(text).macros.map(renderMacro)).toEqual([
      "#define DEMO_F_VIRGL 0",
      "#define DEMO_COMMAND 0x04 /* = 4; 16 bits */",
      "#define DEMO_FLAG_FENCE (1 << 0) /* = 1 */",
      "#define DEMO_CAP_VER(caps, shift) (((caps) >> (shift)) & 0xf) /* version */",
      "#define DEMO_MEM_MASK (~0x0fUL)",
      "#define DEMO_REGS_H",
    ]);
  });

  it("prints a negative value, and a macro without parameters in its parentheses", () => {
    const text = header("#define DEMO_NONE (-1)", "#define DEMO_NOP() 0");
    expect(extractCHeader(text).macros.map(renderMacro)).toEqual([
      "#define DEMO_NONE (-1) /* = -1 */",
      "#define DEMO_NOP() 0",
    ]);
  });

  it("keeps a header comment from ending the comment it is put in", () => {
    const macro = {
      name: "A",
      line: 1,
      text: "0x1",
      value: 1n,
      comment: "ends */ early",
    };
    expect(renderMacro(macro)).toBe("#define A 0x1 /* = 1; ends * / early */");
  });
});

describe("renderEnum", () => {
  const text = header(
    "#define DEMO_BASE 0x10",
    "enum demo_ctrl_type {",
    "\tDEMO_UNDEFINED = 0,",
    "",
    "\t/* 2d commands */",
    "\tDEMO_CMD_GET_DISPLAY_INFO = 0x0100,",
    "\tDEMO_CMD_RESOURCE_CREATE_2D,",
    "\tDEMO_CMD_RESOURCE_UNREF,",
    "\tDEMO_CMD_BASED = DEMO_BASE + 1,",
    "\tDEMO_CMD_AFTER_BASED,",
    "\tDEMO_CMD_SIZED = sizeof(struct demo),",
    "\tDEMO_CMD_UNKNOWN,",
    "\tDEMO_CMD_LAST = (1 << 4),",
    "};",
  );
  const [ctrl] = extractCHeader(text).enums;

  it("gives every enumerator its value, in hex after a hex initializer", () => {
    const shown = [
      "DEMO_UNDEFINED = 0",
      "DEMO_CMD_GET_DISPLAY_INFO = 0x0100",
      "DEMO_CMD_RESOURCE_CREATE_2D = 0x0101",
      "DEMO_CMD_RESOURCE_UNREF = 0x0102",
      "DEMO_CMD_BASED = DEMO_BASE + 1 /* = 17 */",
      "DEMO_CMD_AFTER_BASED = 18",
      "DEMO_CMD_SIZED = sizeof(struct demo)",
      "DEMO_CMD_UNKNOWN",
      "DEMO_CMD_LAST = (1 << 4) /* = 16 */",
    ];
    if (ctrl === undefined) throw new Error("the enum was not read");
    expect(renderEnum(ctrl)).toBe(
      `enum demo_ctrl_type { ${shown.join(", ")} };`,
    );
  });

  it("shows only the named enumerators, with their values in the whole enum", () => {
    if (ctrl === undefined) throw new Error("the enum was not read");
    const only = new Set(["DEMO_CMD_RESOURCE_UNREF", "DEMO_CMD_AFTER_BASED"]);
    expect(renderEnum(ctrl, only)).toBe(
      "enum demo_ctrl_type { DEMO_CMD_RESOURCE_UNREF = 0x0102, DEMO_CMD_AFTER_BASED = 18 }; /* 2 of 9 enumerators */",
    );
    expect(renderEnum(ctrl, new Set())).toBe(
      "enum demo_ctrl_type { }; /* 0 of 9 enumerators */",
    );
  });

  it("counts on with the digits and the case of the last hex initializer", () => {
    const facts = extractCHeader(
      "enum wide { A = 0x00FF, B, C = 7, D, E = 0x1, F, G = 0xfe, H, I };",
    );
    expect(facts.enums.map((one) => renderEnum(one))).toEqual([
      "enum wide { A = 0x00FF, B = 0x0100, C = 7, D = 8, E = 0x1, F = 0x2, G = 0xfe, H = 0xff, I = 0x100 };",
    ]);
  });

  it("writes a typedef around an enum without a tag, and no name without both", () => {
    const facts = extractCHeader(
      header(
        "typedef enum { RED, GREEN = 5, BLUE } color_t;",
        "enum { ANON_A = 1 };",
        "enum demo_none { };",
      ),
    );
    expect(facts.enums.map((one) => renderEnum(one))).toEqual([
      "typedef enum { RED = 0, GREEN = 5, BLUE = 6 } color_t;",
      "enum { ANON_A = 1 };",
      "enum demo_none { };",
    ]);
  });
});

describe("renderStruct", () => {
  it("writes the fields in order with their array and bit-field parts", () => {
    const text = header(
      "struct demo_resource_create_blob {",
      "\tstruct demo_ctrl_hdr hdr;\t/* the header */",
      "\t__le32 resource_id;",
      "\t__le32 x, y, z;",
      "\t__u8 padding[3];",
      "\t__le32 strides[4][4];",
      "\t__le32 modes[DEMO_MAX_SCANOUTS];",
      "\t__u8 data[];",
      "\tstruct demo_node *next; // link",
      "\t__u32 enabled : 1;",
      "};",
    );
    const fields = [
      "struct demo_ctrl_hdr hdr;",
      "__le32 resource_id;",
      "__le32 x;",
      "__le32 y;",
      "__le32 z;",
      "__u8 padding[3];",
      "__le32 strides[4][4];",
      "__le32 modes[DEMO_MAX_SCANOUTS];",
      "__u8 data[];",
      "struct demo_node *next;",
      "__u32 enabled : 1;",
    ];
    expect(extractCHeader(text).structs.map(renderStruct)).toEqual([
      `struct demo_resource_create_blob { ${fields.join(" ")} };`,
    ]);
  });

  it("writes a member without a name as its type alone", () => {
    const text = header(
      "struct demo_ops {",
      "\tvoid (*handler)(int irq, void *data);",
      "\tunsigned int : 4;",
      "\tunsigned int ready : 1;",
      "\tenum demo_state { DEMO_IDLE, DEMO_BUSY } state;",
      "\tconst char *const label;",
      "};",
    );
    expect(extractCHeader(text).structs.map(renderStruct)).toEqual([
      "struct demo_ops { void (*handler)(int irq, void *data); unsigned int : 4; unsigned int ready : 1; enum demo_state state; const char *const label; };",
    ]);
  });

  it("writes unions, attributes, a typedef name and a struct without a name", () => {
    const text = header(
      "typedef struct { int x; int y; } Point;",
      "struct demo_packed {",
      "\t__u8 kind;",
      "\t__le64 addr;",
      "} __attribute__((packed));",
      "union demo_value {",
      "\t__u32 word;",
      "\tunion {",
      "\t\t__le32 size;",
      "\t\t__le64 wide;",
      "\t};",
      "};",
      "typedef union { __u8 b; } __attribute__((packed)) Tiny;",
      "struct { int unnamed; } demo_instance;",
      "struct demo_empty { };",
    );
    expect(extractCHeader(text).structs.map(renderStruct)).toEqual([
      "typedef struct { int x; int y; } Point;",
      "struct demo_packed { __u8 kind; __le64 addr; } __attribute__((packed));",
      "union demo_value { __u32 word; union { __le32 size; __le64 wide; }; };",
      "typedef union { __u8 b; } __attribute__((packed)) Tiny;",
      "struct { int unnamed; };",
      "struct demo_empty { };",
    ]);
  });
});

describe("renderTypedef", () => {
  it("puts the name where C wants it", () => {
    const text = header(
      "typedef __u16 __bitwise __virtio16;",
      "typedef int (*binop)(int, int);",
      "typedef unsigned long demo_ulong, *demo_ulong_p;",
      "typedef __u8 demo_uuid[16];",
      "typedef __le32 demo_grid[4][4];",
      "typedef void (*demo_exit)(int) __attribute__((noreturn));",
      "typedef __signed__ __int128 __s128 __attribute__((aligned(16)));",
      "typedef struct demo_node demo_node_t;",
    );
    expect(extractCHeader(text).typedefs.map(renderTypedef)).toEqual([
      "typedef __u16 __bitwise __virtio16;",
      "typedef int (*binop)(int, int);",
      "typedef unsigned long demo_ulong;",
      "typedef unsigned long *demo_ulong_p;",
      "typedef __u8 demo_uuid[16];",
      "typedef __le32 demo_grid[4][4];",
      "typedef void (*demo_exit)(int) __attribute__((noreturn));",
      "typedef __signed__ __int128 __attribute__((aligned(16))) __s128;",
      "typedef struct demo_node demo_node_t;",
    ]);
  });

  it("writes a very long text with the name last", () => {
    const text = `int ${"[1]".repeat(1000)}`;
    const rendered = renderTypedef({ name: "demo_long", line: 1, text });
    expect(rendered).toBe(`typedef ${text} demo_long;`);
  });
});
