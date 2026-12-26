import { describe, expect, it } from "vitest";

import { extractCHeader } from "./inventionCHeader.js";
import {
  draftKnowledgeFromHeader,
  type HeaderDraft,
} from "./inventionHeaderDraft.js";
import { inventionKnowledgeSchema } from "./inventionLedger.js";

/** A header text from its lines. */
const header = (...lines: string[]): string => `${lines.join("\n")}\n`;

const SHA = "5e".repeat(32);
const NO_CONSTANT = "No constant of the header was selected.";
const NO_STRUCTURE = "No structure of the header was selected.";
const FUNCTIONS = "function bodies are not read: virtio_gpu_is_2d";

/** A cut-down /usr/include/linux/virtio_gpu.h. */
const VIRTIO_GPU = header(
  "#ifndef VIRTIO_GPU_HW_H",
  "#define VIRTIO_GPU_HW_H",
  "",
  "#include <linux/types.h>",
  "",
  "#define VIRTIO_GPU_F_VIRGL               0",
  "#define VIRTIO_GPU_F_EDID                1",
  "",
  "enum virtio_gpu_ctrl_type {",
  "\tVIRTIO_GPU_UNDEFINED = 0,",
  "",
  "\t/* 2d commands */",
  "\tVIRTIO_GPU_CMD_GET_DISPLAY_INFO = 0x0100,",
  "\tVIRTIO_GPU_CMD_RESOURCE_CREATE_2D,",
  "\tVIRTIO_GPU_CMD_RESOURCE_UNREF,",
  "",
  "\t/* cursor commands */",
  "\tVIRTIO_GPU_CMD_UPDATE_CURSOR = 0x0300,",
  "\tVIRTIO_GPU_CMD_MOVE_CURSOR,",
  "",
  "\t/* success responses */",
  "\tVIRTIO_GPU_RESP_OK_NODATA = 0x1100,",
  "\tVIRTIO_GPU_RESP_OK_DISPLAY_INFO,",
  "};",
  "",
  "#define VIRTIO_GPU_FLAG_FENCE         (1 << 0)",
  "",
  "struct virtio_gpu_ctrl_hdr {",
  "\t__le32 type;",
  "\t__le32 flags;",
  "\t__le64 fence_id;",
  "\t__le32 ctx_id;",
  "\t__u8 ring_idx;",
  "\t__u8 padding[3];",
  "};",
  "",
  "struct virtio_gpu_rect {",
  "\t__le32 x;",
  "\t__le32 y;",
  "\t__le32 width;",
  "\t__le32 height;",
  "};",
  "",
  "/* VIRTIO_GPU_CMD_SET_SCANOUT */",
  "struct virtio_gpu_set_scanout {",
  "\tstruct virtio_gpu_ctrl_hdr hdr;",
  "\tstruct virtio_gpu_rect r;",
  "\t__le32 scanout_id;",
  "\t__le32 resource_id;",
  "};",
  "",
  "#define VIRTIO_GPU_CAP_VER(caps)\t(((caps) >> 16) & 0xf) /* capability version */",
  "",
  "static inline int virtio_gpu_is_2d(__u32 type)",
  "{",
  "\treturn type >= 0x0100 && type < 0x0200;",
  "}",
  "",
  "#endif",
);

const ENUMERATORS = [
  "VIRTIO_GPU_UNDEFINED = 0",
  "VIRTIO_GPU_CMD_GET_DISPLAY_INFO = 0x0100",
  "VIRTIO_GPU_CMD_RESOURCE_CREATE_2D = 0x0101",
  "VIRTIO_GPU_CMD_RESOURCE_UNREF = 0x0102",
  "VIRTIO_GPU_CMD_UPDATE_CURSOR = 0x0300",
  "VIRTIO_GPU_CMD_MOVE_CURSOR = 0x0301",
  "VIRTIO_GPU_RESP_OK_NODATA = 0x1100",
  "VIRTIO_GPU_RESP_OK_DISPLAY_INFO = 0x1101",
];
const CTRL_HDR =
  "struct virtio_gpu_ctrl_hdr { __le32 type; __le32 flags; __le64 fence_id; __le32 ctx_id; __u8 ring_idx; __u8 padding[3]; };";
const RECT =
  "struct virtio_gpu_rect { __le32 x; __le32 y; __le32 width; __le32 height; };";
const SET_SCANOUT =
  "struct virtio_gpu_set_scanout { struct virtio_gpu_ctrl_hdr hdr; struct virtio_gpu_rect r; __le32 scanout_id; __le32 resource_id; };";

const cited = { path: "refs/virtio_gpu.h", sha256: SHA, bytes: 1741 };
const FILE = `refs/virtio_gpu.h (sha256 ${SHA}, 1741 bytes)`;
const CITED = `refs/virtio_gpu.h sha256 ${SHA} (1741 bytes)`;

const draftOf = (text: string, names?: readonly string[]): HeaderDraft =>
  draftKnowledgeFromHeader({
    title: "GPU commands",
    header: cited,
    facts: extractCHeader(text),
    ...(names !== undefined && { names }),
  });

const asKnowledge = (draft: HeaderDraft) => {
  const { gaps: _gaps, stated: _stated, ...knowledge } = draft;
  return knowledge;
};

describe("draftKnowledgeFromHeader", () => {
  const draft = draftOf(VIRTIO_GPU);

  it("copies every macro and enum value as the constants", () => {
    expect(draft.what_it_does.split("\n")).toEqual([
      "#define VIRTIO_GPU_F_VIRGL 0",
      "#define VIRTIO_GPU_F_EDID 1",
      `enum virtio_gpu_ctrl_type { ${ENUMERATORS.join(", ")} };`,
      "#define VIRTIO_GPU_FLAG_FENCE (1 << 0) /* = 1 */",
      "#define VIRTIO_GPU_CAP_VER(caps) (((caps) >> 16) & 0xf) /* capability version */",
    ]);
  });

  it("copies every field in order as the layouts", () => {
    expect(draft.how_it_works.split("\n")).toEqual([
      CTRL_HDR,
      RECT,
      SET_SCANOUT,
    ]);
  });

  it("says what was copied, and cites the header as observed", () => {
    expect(draft.what_it_is).toBe(
      `GPU commands: 8 of 8 definitions of the C header ${FILE}, copied as written.`,
    );
    expect(draft.sources).toEqual([
      { basis: "observed", reference: `${CITED}: 8 definitions` },
    ]);
    expect(draft.stated).toBe(8);
    expect(draft.gaps).toEqual([FUNCTIONS]);
  });

  it("validates against the ledger knowledge schema", () => {
    const parsed = inventionKnowledgeSchema.safeParse(asKnowledge(draft));
    expect(parsed.success).toBe(true);
  });

  it("names the first eight functions and counts the others", () => {
    const heads = Array.from({ length: 10 }, (_, i) => `int f${i}(void);`);
    expect(draftOf(header(...heads)).gaps).toEqual([
      "function bodies are not read: f0, f1, f2, f3, f4, f5, f6, f7 and 2 more",
    ]);
  });

  it("keeps header order across kinds, and a nested struct before its parent", () => {
    const mixed = draftOf(
      header(
        "typedef struct demo_node {",
        "\tint v;",
        "} demo_node_t;",
        "struct demo_info {",
        "\tstruct demo_one {",
        "\t\tint a;",
        "\t} one[2];",
        "};",
        "#define DEMO_LATE 2",
        "enum demo_e { DEMO_A };",
        "#define DEMO_LAST 3",
      ),
    );
    expect(mixed.how_it_works.split("\n")).toEqual([
      "struct demo_node { int v; };",
      "typedef struct demo_node demo_node_t;",
      "struct demo_one { int a; };",
      "struct demo_info { struct demo_one one[2]; };",
    ]);
    expect(mixed.what_it_does.split("\n")).toEqual([
      "#define DEMO_LATE 2",
      "enum demo_e { DEMO_A = 0 };",
      "#define DEMO_LAST 3",
    ]);
    expect(mixed.stated).toBe(7);
    expect(mixed.gaps).toEqual([]);
  });
});

describe("draftKnowledgeFromHeader with names", () => {
  it("selects by an exact name", () => {
    const draft = draftOf(VIRTIO_GPU, ["VIRTIO_GPU_F_EDID"]);
    expect(draft.what_it_does).toBe("#define VIRTIO_GPU_F_EDID 1");
    expect(draft.how_it_works).toBe(NO_STRUCTURE);
    expect(draft.what_it_is).toBe(
      `GPU commands: 1 of 8 definitions of the C header ${FILE}, copied as written.`,
    );
    expect(draft.sources[0]?.reference).toBe(
      `${CITED}: 1 definition, names VIRTIO_GPU_F_EDID`,
    );
    expect(draft.stated).toBe(1);
  });

  it("selects by a prefix", () => {
    const draft = draftOf(VIRTIO_GPU, ["VIRTIO_GPU_F_*"]);
    expect(draft.what_it_does).toBe(
      "#define VIRTIO_GPU_F_VIRGL 0\n#define VIRTIO_GPU_F_EDID 1",
    );
    expect(draft.stated).toBe(2);
  });

  it("shows only the enumerators a prefix names, with their values", () => {
    const commands = ENUMERATORS.slice(1, 6).join(", ");
    const draft = draftOf(VIRTIO_GPU, ["VIRTIO_GPU_CMD_*"]);
    expect(draft.what_it_does).toBe(
      `enum virtio_gpu_ctrl_type { ${commands} }; /* 5 of 8 enumerators */`,
    );
    expect(draft.stated).toBe(1);
    const one = draftOf(VIRTIO_GPU, ["VIRTIO_GPU_CMD_MOVE_CURSOR"]);
    expect(one.what_it_does).toBe(
      "enum virtio_gpu_ctrl_type { VIRTIO_GPU_CMD_MOVE_CURSOR = 0x0301 }; /* 1 of 8 enumerators */",
    );
  });

  it("pulls in the structs a selected struct embeds", () => {
    const draft = draftOf(VIRTIO_GPU, ["virtio_gpu_set_scanout"]);
    expect(draft.how_it_works.split("\n")).toEqual([
      CTRL_HDR,
      RECT,
      SET_SCANOUT,
    ]);
    expect(draft.what_it_does).toBe(NO_CONSTANT);
    expect(draft.stated).toBe(3);
    const rect = draftOf(VIRTIO_GPU, ["virtio_gpu_rect"]);
    expect(rect.how_it_works).toBe(RECT);
  });

  it("reports a name that matches nothing, and keeps the names in the source", () => {
    const names = ["virtio_gpu_nothing", "VIRTIO_GPU_F_EDID"];
    const draft = draftOf(VIRTIO_GPU, names);
    expect(draft.gaps).toEqual([
      "names: nothing in the header matches virtio_gpu_nothing",
      FUNCTIONS,
    ]);
    expect(draft.sources).toEqual([
      {
        basis: "observed",
        reference: `${CITED}: 1 definition, names virtio_gpu_nothing, VIRTIO_GPU_F_EDID`,
      },
    ]);
    const parsed = inventionKnowledgeSchema.safeParse(asKnowledge(draft));
    expect(parsed.success).toBe(true);
  });
});

describe("draftKnowledgeFromHeader limits", () => {
  it("leaves out whole the definitions that no longer fit", () => {
    const lines = Array.from(
      { length: 300 },
      (_, index) => `#define REG_${1000 + index} ${1000 + index}`,
    );
    const draft = draftOf(header(...lines));
    const written = draft.what_it_does.split("\n");
    expect(written).toEqual(lines.slice(0, 181));
    expect(draft.what_it_does).toHaveLength(3981);
    expect(draft.stated).toBe(181);
    expect(draft.gaps).toEqual([
      "119 definitions did not fit: REG_1181, REG_1182, REG_1183, REG_1184, REG_1185, REG_1186, REG_1187, REG_1188; gather again with names",
    ]);
    expect(draft.what_it_is).toContain(": 181 of 300 definitions of ");
    expect(draft.sources[0]?.reference).toBe(`${CITED}: 181 definitions`);
    const parsed = inventionKnowledgeSchema.safeParse(asKnowledge(draft));
    expect(parsed.success).toBe(true);
  });

  it("goes on after a definition that is too long for a text", () => {
    const names = Array.from({ length: 400 }, (_, index) => 1000 + index);
    const draft = draftOf(
      header(
        `enum big { ${names.map((name) => `B${name}`).join(", ")} };`,
        "#define AFTER 1",
        `struct huge { ${names.map((name) => `int f${name};`).join(" ")} };`,
        "struct small { int a; };",
      ),
    );
    expect(draft.what_it_does).toBe("#define AFTER 1");
    expect(draft.how_it_works).toBe("struct small { int a; };");
    expect(draft.stated).toBe(2);
    expect(draft.gaps).toEqual([
      "2 definitions did not fit: big, huge; gather again with names",
    ]);
    expect(draft.what_it_is).toContain(": 2 of 4 definitions of ");
  });

  it("states the two placeholder sentences when nothing is selected", () => {
    const empty = draftOf("");
    expect(empty.what_it_does).toBe(NO_CONSTANT);
    expect(empty.how_it_works).toBe(NO_STRUCTURE);
    expect(empty.what_it_is).toBe(
      `GPU commands: 0 of 0 definitions of the C header ${FILE}, copied as written.`,
    );
    expect(empty.sources[0]?.reference).toBe(`${CITED}: 0 definitions`);
    expect(empty.stated).toBe(0);
    expect(empty.gaps).toEqual([]);
    const parsed = inventionKnowledgeSchema.safeParse(asKnowledge(empty));
    expect(parsed.success).toBe(true);
    expect(draftOf(VIRTIO_GPU, []).stated).toBe(8);
  });

  it("cuts a long path to the limits of the schema", () => {
    const path = `/${"d".repeat(5000)}/x.h`;
    const long = draftKnowledgeFromHeader({
      title: "T",
      header: { path, sha256: SHA, bytes: 1 },
      facts: extractCHeader("#define A 1\n"),
      names: ["A"],
    });
    expect(long.what_it_is).toHaveLength(4000);
    expect(long.sources[0]?.reference).toHaveLength(2000);
    expect(long.what_it_does).toBe("#define A 1");
    const parsed = inventionKnowledgeSchema.safeParse(asKnowledge(long));
    expect(parsed.success).toBe(true);
  });
});
