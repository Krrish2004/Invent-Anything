import { describe, expect, it } from "vitest";

import {
  extractCHeader,
  type CHeaderEnum,
  type CHeaderEnumerator,
  type CHeaderFacts,
  type CHeaderField,
  type CHeaderMacro,
  type CHeaderStruct,
  type CHeaderTypedef,
} from "./inventionCHeader.js";

const NOTHING: CHeaderFacts = {
  macros: [],
  enums: [],
  structs: [],
  typedefs: [],
  functions: [],
};

/** A header text from its lines. */
const header = (...lines: string[]): string => `${lines.join("\n")}\n`;

describe("extractCHeader macros", () => {
  it("reads the text, the value and the comment of each #define", () => {
    const text = header(
      "#ifndef DEMO_REGS_H",
      "#define DEMO_REGS_H",
      "",
      "#define DEMO_STD_NUM_BARS\t6\t/* Number of standard BARs */",
      "#define DEMO_COMMAND\t\t0x04\t/* 16 bits */",
      "#define DEMO_FLAG_FENCE         (1 << 0)",
      "#define DEMO_FLAG_RING_IDX      (1 << 1)",
      "#define DEMO_FLAGS (DEMO_FLAG_FENCE | DEMO_FLAG_RING_IDX)",
      "#define  DEMO_MEM_MASK\t(~0x0fUL)",
      "#define DEMO_CAP_VER(header)\t((header >> 16) & 0xf)",
      "#define DEMO_LONG (0x100 | \\",
      "\t\t   0x001)",
      "#define DEMO_AFTER DEMO_LONG",
      "#endif",
    );
    const flags = "(DEMO_FLAG_FENCE | DEMO_FLAG_RING_IDX)";
    const macros: CHeaderMacro[] = [
      { name: "DEMO_REGS_H", line: 2, text: "" },
      {
        name: "DEMO_STD_NUM_BARS",
        line: 4,
        text: "6",
        value: 6n,
        comment: "Number of standard BARs",
      },
      {
        name: "DEMO_COMMAND",
        line: 5,
        text: "0x04",
        value: 4n,
        comment: "16 bits",
      },
      { name: "DEMO_FLAG_FENCE", line: 6, text: "(1 << 0)", value: 1n },
      { name: "DEMO_FLAG_RING_IDX", line: 7, text: "(1 << 1)", value: 2n },
      { name: "DEMO_FLAGS", line: 8, text: flags, value: 3n },
      { name: "DEMO_MEM_MASK", line: 9, text: "(~0x0fUL)" },
      {
        name: "DEMO_CAP_VER",
        line: 10,
        params: ["header"],
        text: "((header >> 16) & 0xf)",
      },
      { name: "DEMO_LONG", line: 11, text: "(0x100 | 0x001)", value: 257n },
      { name: "DEMO_AFTER", line: 13, text: "DEMO_LONG", value: 257n },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, macros });
  });

  it("gives no value to a name defined twice with different texts", () => {
    const text = header(
      "#define TWICE 1",
      "#define USES_TWICE (TWICE + 1)",
      "#define TWICE 2",
      "#define SAME 4",
      "#define SAME 4",
      "#define USES_SAME (SAME * 2)",
    );
    const macros: CHeaderMacro[] = [
      { name: "TWICE", line: 1, text: "1" },
      { name: "USES_TWICE", line: 2, text: "(TWICE + 1)" },
      { name: "TWICE", line: 3, text: "2" },
      { name: "SAME", line: 4, text: "4", value: 4n },
      { name: "SAME", line: 5, text: "4", value: 4n },
      { name: "USES_SAME", line: 6, text: "(SAME * 2)", value: 8n },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, macros });
  });

  it("reads both branches of #if and #else", () => {
    const text = header(
      "#ifdef __KERNEL__",
      "#define REG_WIDTH 32",
      "struct reg { __u32 value; };",
      "#else",
      "#define REG_WIDTH 64",
      "struct reg { __u64 value; };",
      "#endif",
    );
    const macros: CHeaderMacro[] = [
      { name: "REG_WIDTH", line: 2, text: "32" },
      { name: "REG_WIDTH", line: 5, text: "64" },
    ];
    const structs: CHeaderStruct[] = [
      {
        kind: "struct",
        name: "reg",
        line: 3,
        fields: [{ type: "__u32", name: "value" }],
      },
      {
        kind: "struct",
        name: "reg",
        line: 6,
        fields: [{ type: "__u64", name: "value" }],
      },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, macros, structs });
  });
});

describe("extractCHeader enums", () => {
  it("counts on from each initializer and stops at one it cannot decide", () => {
    const text = header(
      "#define DEMO_BASE 0x10",
      "enum demo_ctrl_type {",
      "\tDEMO_UNDEFINED = 0,",
      "",
      "\t/* 2d commands */",
      "\tDEMO_CMD_GET_DISPLAY_INFO = 0x0100,",
      "\tDEMO_CMD_RESOURCE_CREATE_2D,",
      "\tDEMO_CMD_RESOURCE_UNREF,",
      "",
      "\t/* cursor commands */",
      "\tDEMO_CMD_UPDATE_CURSOR = 0x0300,",
      "\tDEMO_CMD_MOVE_CURSOR,",
      "\tDEMO_CMD_BASED = DEMO_BASE + 1,",
      "\tDEMO_CMD_SIZED = sizeof(struct demo),",
      "\tDEMO_CMD_UNKNOWN,",
      "\tDEMO_CMD_LAST = (1 << 4),",
      "};",
    );
    const enumerators: CHeaderEnumerator[] = [
      { name: "DEMO_UNDEFINED", text: "0", value: 0n },
      { name: "DEMO_CMD_GET_DISPLAY_INFO", text: "0x0100", value: 256n },
      { name: "DEMO_CMD_RESOURCE_CREATE_2D", value: 257n },
      { name: "DEMO_CMD_RESOURCE_UNREF", value: 258n },
      { name: "DEMO_CMD_UPDATE_CURSOR", text: "0x0300", value: 768n },
      { name: "DEMO_CMD_MOVE_CURSOR", value: 769n },
      { name: "DEMO_CMD_BASED", text: "DEMO_BASE + 1", value: 17n },
      { name: "DEMO_CMD_SIZED", text: "sizeof(struct demo)" },
      { name: "DEMO_CMD_UNKNOWN" },
      { name: "DEMO_CMD_LAST", text: "(1 << 4)", value: 16n },
    ];
    const facts = extractCHeader(text);
    expect(facts.enums).toEqual([
      { name: "demo_ctrl_type", line: 2, enumerators },
    ]);
    expect(facts.macros).toEqual([
      { name: "DEMO_BASE", line: 1, text: "0x10", value: 16n },
    ]);
  });

  it("names an enum by its tag, else by its typedef, else not at all", () => {
    const text = header(
      "#define EARLY BLUE",
      "typedef enum { RED, GREEN = 5, BLUE } color_t;",
      "enum { ANON_A = 1 };",
      "enum demo_shm_id {",
      "\tDEMO_SHM_UNDEFINED = 0,",
      "\tDEMO_SHM_HOST_VISIBLE = 1",
      "};",
      "#define LATE (BLUE + ANON_A)",
    );
    const enums: CHeaderEnum[] = [
      {
        name: "color_t",
        aliased: true,
        line: 2,
        enumerators: [
          { name: "RED", value: 0n },
          { name: "GREEN", text: "5", value: 5n },
          { name: "BLUE", value: 6n },
        ],
      },
      {
        name: null,
        line: 3,
        enumerators: [{ name: "ANON_A", text: "1", value: 1n }],
      },
      {
        name: "demo_shm_id",
        line: 4,
        enumerators: [
          { name: "DEMO_SHM_UNDEFINED", text: "0", value: 0n },
          { name: "DEMO_SHM_HOST_VISIBLE", text: "1", value: 1n },
        ],
      },
    ];
    const macros: CHeaderMacro[] = [
      { name: "EARLY", line: 1, text: "BLUE" },
      { name: "LATE", line: 8, text: "(BLUE + ANON_A)", value: 7n },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, macros, enums });
  });
});

describe("extractCHeader struct fields", () => {
  it("reads fields, arrays, pointers, bit-fields and their comments", () => {
    const text = header(
      "/* DEMO_CMD_RESOURCE_CREATE_BLOB */",
      "struct demo_resource_create_blob {",
      "\tstruct demo_ctrl_hdr hdr;\t/* the header */",
      "\t__le32 resource_id;",
      "#define DEMO_BLOB_MEM_GUEST             0x0001",
      "#define DEMO_BLOB_MEM_HOST3D            0x0002",
      "\t/* zero is invalid blob mem */",
      "\t__le32 blob_mem;",
      "\t__le32 x, y, z;",
      "\t__u8 padding[3];",
      "\t__le32 strides[4][4];",
      "\t__le32 modes[DEMO_MAX_SCANOUTS];",
      "\t__u8 data[];",
      "\tstruct demo_node *next; // link",
      "\t__u32 enabled : 1;",
      "\t/*",
      "\t * nr_entries entries follow",
      "\t */",
      "};",
    );
    const fields: CHeaderField[] = [
      { type: "struct demo_ctrl_hdr", name: "hdr", comment: "the header" },
      { type: "__le32", name: "resource_id" },
      { type: "__le32", name: "blob_mem" },
      { type: "__le32", name: "x" },
      { type: "__le32", name: "y" },
      { type: "__le32", name: "z" },
      { type: "__u8", name: "padding", array: "[3]" },
      { type: "__le32", name: "strides", array: "[4][4]" },
      { type: "__le32", name: "modes", array: "[DEMO_MAX_SCANOUTS]" },
      { type: "__u8", name: "data", array: "[]" },
      { type: "struct demo_node *", name: "next", comment: "link" },
      { type: "__u32", name: "enabled", bits: "1" },
    ];
    const macros: CHeaderMacro[] = [
      { name: "DEMO_BLOB_MEM_GUEST", line: 5, text: "0x0001", value: 1n },
      { name: "DEMO_BLOB_MEM_HOST3D", line: 6, text: "0x0002", value: 2n },
    ];
    const blob: CHeaderStruct = {
      kind: "struct",
      name: "demo_resource_create_blob",
      line: 2,
      fields,
    };
    const structs = [blob];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, macros, structs });
  });

  it("reports a nested struct with a tag on its own, before its parent", () => {
    const text = header(
      "#define DEMO_MAX_SCANOUTS 16",
      "struct demo_resp_display_info {",
      "\tstruct demo_ctrl_hdr hdr;",
      "\tstruct demo_display_one {",
      "\t\tstruct demo_rect r;",
      "\t\t__le32 enabled;",
      "\t\t__le32 flags;",
      "\t} pmodes[DEMO_MAX_SCANOUTS];",
      "};",
    );
    const one: CHeaderStruct = {
      kind: "struct",
      name: "demo_display_one",
      line: 4,
      fields: [
        { type: "struct demo_rect", name: "r" },
        { type: "__le32", name: "enabled" },
        { type: "__le32", name: "flags" },
      ],
    };
    const pmodes: CHeaderField = {
      type: "struct demo_display_one",
      name: "pmodes",
      array: "[DEMO_MAX_SCANOUTS]",
    };
    const info: CHeaderStruct = {
      kind: "struct",
      name: "demo_resp_display_info",
      line: 2,
      fields: [{ type: "struct demo_ctrl_hdr", name: "hdr" }, pmodes],
    };
    const macros: CHeaderMacro[] = [
      { name: "DEMO_MAX_SCANOUTS", line: 1, text: "16", value: 16n },
    ];
    const structs = [one, info];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, macros, structs });
  });

  it("keeps a member it cannot split, and reads an enum inside a struct", () => {
    const text = header(
      "struct demo_ops {",
      "\tvoid (*handler)(int irq, void *data);",
      "\tunsigned int : 4;",
      "\tunsigned int ready : 1;",
      "\tenum demo_state { DEMO_IDLE, DEMO_BUSY } state;",
      "\tconst char *const label;",
      "};",
    );
    const fields: CHeaderField[] = [
      { type: "void (*handler)(int irq, void *data)", name: "" },
      { type: "unsigned int", name: "", bits: "4" },
      { type: "unsigned int", name: "ready", bits: "1" },
      { type: "enum demo_state", name: "state" },
      { type: "const char *const", name: "label" },
    ];
    const structs: CHeaderStruct[] = [
      { kind: "struct", name: "demo_ops", line: 1, fields },
    ];
    const enums: CHeaderEnum[] = [
      {
        name: "demo_state",
        line: 5,
        enumerators: [
          { name: "DEMO_IDLE", value: 0n },
          { name: "DEMO_BUSY", value: 1n },
        ],
      },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, enums, structs });
  });
});

describe("extractCHeader unnamed and typedef structs", () => {
  it("keeps an unnamed nested member as the type of its field", () => {
    const text = header(
      "struct demo_dev_part_hdr {",
      "\t__le16 part_type;",
      "\tunion {",
      "\t\tstruct {",
      "\t\t\t__le32 offset;",
      "\t\t\t__le32 reserved;",
      "\t\t} pci_common_cfg;",
      "\t\tstruct {",
      "\t\t\t__le16 index;",
      "\t\t\t__u8 reserved[6];",
      "\t\t} vq_index;",
      "\t} selector;",
      "\tunion {",
      "\t\t__le32 size;",
      "\t\t__le64 wide;",
      "\t};",
      "\t__le32 length;",
      "};",
      "",
      "union demo_value {",
      "\t__u32 word;",
      "\t__u8 bytes[4];",
      "};",
    );
    const selector =
      "union { struct { __le32 offset; __le32 reserved; } pci_common_cfg; struct { __le16 index; __u8 reserved[6]; } vq_index; }";
    const structs: CHeaderStruct[] = [
      {
        kind: "struct",
        name: "demo_dev_part_hdr",
        line: 1,
        fields: [
          { type: "__le16", name: "part_type" },
          { type: selector, name: "selector" },
          { type: "union { __le32 size; __le64 wide; }", name: "" },
          { type: "__le32", name: "length" },
        ],
      },
      {
        kind: "union",
        name: "demo_value",
        line: 20,
        fields: [
          { type: "__u32", name: "word" },
          { type: "__u8", name: "bytes", array: "[4]" },
        ],
      },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, structs });
  });

  it("names a struct by its tag, else by its typedef, and reads attributes", () => {
    const text = header(
      "typedef struct { int x; int y; } Point;",
      "typedef struct demo_node {",
      "\tint v;",
      "\tstruct demo_node *next;",
      "} demo_node_t, *demo_node_p;",
      "struct demo_packed {",
      "\t__u8 kind;",
      "\t__le64 addr;",
      "} __attribute__((packed));",
      "struct __attribute__((aligned(8))) demo_aligned { __u8 b; } __packed;",
      "struct demo_forward;",
      "struct { int unnamed; } demo_instance;",
    );
    const point: CHeaderField[] = [
      { type: "int", name: "x" },
      { type: "int", name: "y" },
    ];
    const node: CHeaderField[] = [
      { type: "int", name: "v" },
      { type: "struct demo_node *", name: "next" },
    ];
    const packed: CHeaderField[] = [
      { type: "__u8", name: "kind" },
      { type: "__le64", name: "addr" },
    ];
    const aligned = "__attribute__((aligned(8))) __packed";
    const structs: CHeaderStruct[] = [
      { kind: "struct", name: "Point", aliased: true, line: 1, fields: point },
      { kind: "struct", name: "demo_node", line: 2, fields: node },
      {
        kind: "struct",
        name: "demo_packed",
        line: 6,
        fields: packed,
        attributes: "__attribute__((packed))",
      },
      {
        kind: "struct",
        name: "demo_aligned",
        line: 10,
        fields: [{ type: "__u8", name: "b" }],
        attributes: aligned,
      },
      {
        kind: "struct",
        name: null,
        line: 12,
        fields: [{ type: "int", name: "unnamed" }],
      },
    ];
    const typedefs: CHeaderTypedef[] = [
      { name: "demo_node_t", line: 2, text: "struct demo_node" },
      { name: "demo_node_p", line: 2, text: "struct demo_node *" },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, structs, typedefs });
  });
});

describe("extractCHeader odd members", () => {
  it("keeps the attributes after an unnamed nested member in its type", () => {
    const text = header(
      "struct demo_frame {",
      "\tunion {",
      "\t\t__u8 len;",
      "\t\t__u8 dlc;",
      "\t} __attribute__((packed)); /* no padding */",
      "\tstruct { __u8 a; __le32 b; } __attribute__ ((packed)) inner;",
      "\tenum { DEMO_OFF, DEMO_ON } __attribute__((packed)) power;",
      "};",
    );
    const fields: CHeaderField[] = [
      {
        type: "union { __u8 len; __u8 dlc; } __attribute__((packed))",
        name: "",
        comment: "no padding",
      },
      {
        type: "struct { __u8 a; __le32 b; } __attribute__ ((packed))",
        name: "inner",
      },
      {
        type: "enum { DEMO_OFF, DEMO_ON } __attribute__((packed))",
        name: "power",
      },
    ];
    const enums: CHeaderEnum[] = [
      {
        name: null,
        line: 7,
        enumerators: [
          { name: "DEMO_OFF", value: 0n },
          { name: "DEMO_ON", value: 1n },
        ],
      },
    ];
    const structs: CHeaderStruct[] = [
      { kind: "struct", name: "demo_frame", line: 1, fields },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, enums, structs });
  });

  it("ends a last member without a semicolon before the brace of its parent", () => {
    const text = header(
      "struct demo_stats {",
      "\tint a;",
      "#define DEMO_ITEM(i) int i",
      "\tDEMO_STAT_ITEMS",
      "#undef DEMO_ITEM",
      "};",
    );
    expect(extractCHeader(text).structs).toEqual([
      {
        kind: "struct",
        name: "demo_stats",
        line: 1,
        fields: [
          { type: "int", name: "a" },
          { type: "DEMO_STAT_ITEMS", name: "" },
        ],
      },
    ]);
    const closed = extractCHeader("struct s { int a; int b } /* end */;");
    expect(closed.structs[0]?.fields).toEqual([
      { type: "int", name: "a" },
      { type: "int", name: "b" },
    ]);
  });
});

describe("extractCHeader typedefs and functions", () => {
  it("reads a typedef without a body: its name and the rest as text", () => {
    const text = header(
      "typedef __u16 __bitwise __virtio16;",
      "typedef struct vring_desc __attribute__((aligned(VRING_DESC_ALIGN_SIZE)))",
      "\tvring_desc_t;",
      "typedef int (*binop)(int, int);",
      "typedef unsigned long demo_ulong, *demo_ulong_p;",
      "typedef __u8 demo_uuid[16];",
      "__extension__ typedef unsigned long long demo_u64;",
    );
    const desc =
      "struct vring_desc __attribute__((aligned(VRING_DESC_ALIGN_SIZE)))";
    const typedefs: CHeaderTypedef[] = [
      { name: "__virtio16", line: 1, text: "__u16 __bitwise" },
      { name: "vring_desc_t", line: 2, text: desc },
      { name: "binop", line: 4, text: "int (*)(int, int)" },
      { name: "demo_ulong", line: 5, text: "unsigned long" },
      { name: "demo_ulong_p", line: 5, text: "unsigned long *" },
      { name: "demo_uuid", line: 6, text: "__u8 [16]" },
      { name: "demo_u64", line: 7, text: "unsigned long long" },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, typedefs });
  });

  it("finds the name of a typedef that an attribute follows", () => {
    const text = header(
      "typedef __signed__ __int128 __s128 __attribute__((aligned(16)));",
      "typedef unsigned __int128 __u128 __attribute__((aligned(16)));",
      "typedef void (*demo_exit)(int) __attribute__((noreturn));",
    );
    const aligned = "__attribute__((aligned(16)))";
    const leaves = "void (*)(int) __attribute__((noreturn))";
    const typedefs: CHeaderTypedef[] = [
      { name: "__s128", line: 1, text: `__signed__ __int128 ${aligned}` },
      { name: "__u128", line: 2, text: `unsigned __int128 ${aligned}` },
      { name: "demo_exit", line: 3, text: leaves },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, typedefs });
  });

  it("lists the head of each prototype and definition, and skips bodies", () => {
    const text = header(
      "static inline const char *demo_name(int id)",
      "{",
      '\tif (id > 0) { return "x}"; }',
      '\treturn "{";',
      "}",
      "",
      "static __inline__ void demo_init(struct demo *d, unsigned int num,",
      "\t\t\t\t unsigned long align)",
      "{",
      "\td->num = num;",
      "}",
      "",
      "int demo_add(int a, int b);",
      "extern int demo_counter;",
      "struct demo_node *demo_make(void);",
      "static const int demo_table[] = { 1, 2, 3 };",
    );
    const functions = [
      "static inline const char *demo_name(int id)",
      "static __inline__ void demo_init(struct demo *d, unsigned int num, unsigned long align)",
      "int demo_add(int a, int b)",
      "struct demo_node *demo_make(void)",
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, functions });
  });
});

describe("extractCHeader odd input", () => {
  it("reads CRLF line ends", () => {
    const text = "#define A 1\r\nstruct s {\r\n\t__u8 b; /* c */\r\n};\r\n";
    const macros: CHeaderMacro[] = [
      { name: "A", line: 1, text: "1", value: 1n },
    ];
    const fields: CHeaderField[] = [{ type: "__u8", name: "b", comment: "c" }];
    const structs: CHeaderStruct[] = [
      { kind: "struct", name: "s", line: 2, fields },
    ];
    expect(extractCHeader(text)).toEqual({ ...NOTHING, macros, structs });
  });

  it("reads an empty text", () => {
    expect(extractCHeader("")).toEqual(NOTHING);
    expect(extractCHeader("\n\n/* only a comment */\n")).toEqual(NOTHING);
  });

  it("leaves a field out when it is unknown, and never sets it to undefined", () => {
    const text = "#define N 1\nenum e { A };\nstruct s { int f; };\n";
    expect(extractCHeader(text)).toStrictEqual({
      macros: [{ name: "N", line: 1, text: "1", value: 1n }],
      enums: [{ name: "e", line: 2, enumerators: [{ name: "A", value: 0n }] }],
      structs: [
        {
          kind: "struct",
          name: "s",
          line: 3,
          fields: [{ type: "int", name: "f" }],
        },
      ],
      typedefs: [],
      functions: [],
    });
  });

  it("keeps what it read of a text that is cut off or unbalanced", () => {
    const cut = "#define KEPT 1\nstruct cut {\n\t__le32 a;\n\t__le32 b;\n";
    const fields: CHeaderField[] = [
      { type: "__le32", name: "a" },
      { type: "__le32", name: "b" },
    ];
    expect(extractCHeader(cut)).toEqual({
      ...NOTHING,
      macros: [{ name: "KEPT", line: 1, text: "1", value: 1n }],
      structs: [{ kind: "struct", name: "cut", line: 2, fields }],
    });
    expect(extractCHeader("typedef struct { int v;")).toEqual({
      ...NOTHING,
      structs: [
        {
          kind: "struct",
          name: null,
          line: 1,
          fields: [{ type: "int", name: "v" }],
        },
      ],
    });
    expect(extractCHeader("enum cut { A = 1, B").enums).toEqual([
      {
        name: "cut",
        line: 1,
        enumerators: [
          { name: "A", text: "1", value: 1n },
          { name: "B", value: 2n },
        ],
      },
    ]);
    const late = extractCHeader("int a; } struct late { int z; };");
    expect(late.structs.map(({ name }) => name)).toEqual(["late"]);
  });

  it("never throws", () => {
    const odd = [
      "}",
      "{{{{",
      "((((",
      "#define",
      "#",
      "/*",
      '"',
      "'",
      "\\",
      "#define X \\",
      "struct",
      "struct {",
      "enum {",
      "enum e { A = ",
      "typedef",
      "typedef struct",
      "typedef int (*",
      "int f(",
      ";;;",
      "{".repeat(20_000),
      "(".repeat(20_000),
      `${"struct n { ".repeat(100)}int x;${" } m;".repeat(100)}`,
      `enum big { ${"A, ".repeat(5000)} };`,
    ];
    for (const text of odd)
      expect(() => extractCHeader(text), text.slice(0, 40)).not.toThrow();
  });

  it("reads a long run of white space in linear time", () => {
    const text = `struct${" ".repeat(400_000)}a b { int x; };`;
    expect(extractCHeader(text)).toEqual(NOTHING);
  });

  it("reads a header as long as pci_regs.h", () => {
    const line = (index: number): string =>
      `#define  REG_${index}\t0x${index.toString(16)}\t/* reg */`;
    const lines = Array.from({ length: 1400 }, (_, index) => line(index));
    const { macros } = extractCHeader(lines.join("\n"));
    expect(macros).toHaveLength(1400);
    expect(macros.at(-1)).toEqual({
      name: "REG_1399",
      line: 1400,
      text: "0x577",
      value: 1399n,
      comment: "reg",
    });
  });
});
