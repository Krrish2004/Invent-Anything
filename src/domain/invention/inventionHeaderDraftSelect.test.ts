import { describe, expect, it } from "vitest";

import { extractCHeader } from "./inventionCHeader.js";
import { selectHeaderDefinitions } from "./inventionHeaderDraftSelect.js";

/** A header text from its lines. */
const header = (...lines: string[]): string => `${lines.join("\n")}\n`;

const FACTS = extractCHeader(
  header(
    "#ifndef DEMO_GPU_H",
    "#define DEMO_GPU_H",
    "#define DEMO_F_VIRGL 0",
    "#define DEMO_F_EDID 1",
    "#define DEMO_FLAG_FENCE (1 << 0)",
    "#define DEMO_MAX_SCANOUTS 16",
    "enum demo_ctrl_type {",
    "\tDEMO_UNDEFINED = 0,",
    "\tDEMO_CMD_GET_DISPLAY_INFO = 0x0100,",
    "\tDEMO_CMD_SET_SCANOUT,",
    "\tDEMO_RESP_OK_NODATA = 0x1100,",
    "};",
    "enum { DEMO_QUEUES = 2 };",
    "struct demo_ctrl_hdr { __le32 type; __le32 flags; };",
    "struct demo_rect { __le32 x; __le32 y; };",
    "typedef struct demo_rect demo_rect_t;",
    "struct demo_display_one { demo_rect_t r; __le32 enabled; };",
    "struct demo_resp_display_info {",
    "\tstruct demo_ctrl_hdr hdr;",
    "\tstruct demo_display_one pmodes[DEMO_MAX_SCANOUTS];",
    "\t__le32 queues[DEMO_QUEUES];",
    "\tstruct demo_cursor *cursor;",
    "};",
    "struct demo_cursor { __le32 x; };",
    "typedef __u8 demo_uuid[16];",
    "#endif",
  ),
);

/** A selection by its names; an enum with the enumerators it shows, or `all`. */
const pick = (names: readonly string[], facts = FACTS) => {
  const selection = selectHeaderDefinitions(facts, names);
  return {
    macros: selection.macros.map((macro) => macro.name),
    enums: selection.enums.map(({ enumeration, only }) => [
      enumeration.name,
      only === undefined ? "all" : [...only],
    ]),
    structs: selection.structs.map((struct) => struct.name),
    typedefs: selection.typedefs.map((typedef) => typedef.name),
    unmatched: selection.unmatched,
    total: selection.total,
  };
};

const NONE = {
  macros: [],
  enums: [],
  structs: [],
  typedefs: [],
  unmatched: [],
};

describe("selectHeaderDefinitions", () => {
  it("selects every definition that states something without names", () => {
    expect(pick([])).toEqual({
      macros: [
        "DEMO_F_VIRGL",
        "DEMO_F_EDID",
        "DEMO_FLAG_FENCE",
        "DEMO_MAX_SCANOUTS",
      ],
      enums: [
        ["demo_ctrl_type", "all"],
        [null, "all"],
      ],
      structs: [
        "demo_ctrl_hdr",
        "demo_rect",
        "demo_display_one",
        "demo_resp_display_info",
        "demo_cursor",
      ],
      typedefs: ["demo_rect_t", "demo_uuid"],
      unmatched: [],
      total: 13,
    });
  });

  it("selects by an exact name and by a prefix", () => {
    const exact = { ...NONE, macros: ["DEMO_F_EDID"], total: 13 };
    expect(pick(["DEMO_F_EDID"])).toEqual(exact);
    const prefix = { ...NONE, macros: ["DEMO_F_VIRGL", "DEMO_F_EDID"] };
    expect(pick(["DEMO_F_*"])).toEqual({ ...prefix, total: 13 });
    const uuid = { ...NONE, typedefs: ["demo_uuid"], total: 13 };
    expect(pick(["demo_uuid"])).toEqual(uuid);
  });

  it("selects an enum by its name, or only the enumerators that are named", () => {
    const whole = { ...NONE, enums: [["demo_ctrl_type", "all"]], total: 13 };
    expect(pick(["demo_ctrl_type"])).toEqual(whole);
    const commands = ["DEMO_CMD_GET_DISPLAY_INFO", "DEMO_CMD_SET_SCANOUT"];
    expect(pick(["DEMO_CMD_*"]).enums).toEqual([["demo_ctrl_type", commands]]);
    expect(pick(["DEMO_QUEUES", "DEMO_RESP_OK_NODATA"]).enums).toEqual([
      ["demo_ctrl_type", ["DEMO_RESP_OK_NODATA"]],
      [null, ["DEMO_QUEUES"]],
    ]);
    expect(pick(["demo_ctrl_type", "DEMO_CMD_*"])).toEqual(whole);
  });

  it("pulls in the layouts a selected layout holds by value, not those behind a pointer", () => {
    expect(pick(["demo_resp_display_info"])).toEqual({
      macros: ["DEMO_MAX_SCANOUTS"],
      enums: [[null, ["DEMO_QUEUES"]]],
      structs: [
        "demo_ctrl_hdr",
        "demo_rect",
        "demo_display_one",
        "demo_resp_display_info",
      ],
      typedefs: ["demo_rect_t"],
      unmatched: [],
      total: 13,
    });
    expect(pick(["demo_cursor"]).structs).toEqual(["demo_cursor"]);
  });

  it("follows a typedef to the struct it names", () => {
    const viaTypedef = pick(["demo_rect_t"]);
    expect(viaTypedef.typedefs).toEqual(["demo_rect_t"]);
    expect(viaTypedef.structs).toEqual(["demo_rect"]);
    const facts = extractCHeader(
      header(
        "typedef struct { int x; } Point;",
        "struct demo_tagged { int y; };",
        "typedef struct demo_tagged Point_t;",
        "struct demo_line { Point a; Point *b; struct Point c; Point_t d[2]; };",
      ),
    );
    expect(pick(["demo_line"], facts)).toEqual({
      ...NONE,
      structs: ["Point", "demo_tagged", "demo_line"],
      typedefs: ["Point_t"],
      total: 4,
    });
  });

  it("selects a macro without a text only when names ask for it", () => {
    const guard = { ...NONE, macros: ["DEMO_GPU_H"], total: 14 };
    expect(pick(["DEMO_GPU_H"])).toEqual(guard);
    expect(pick(["DEMO_G*"])).toEqual(guard);
  });

  it("reports the names that fit nothing", () => {
    const picked = pick(["demo_nothing", "DEMO_F_EDID", "DEMO_X_*", "ctrl"]);
    expect(picked.unmatched).toEqual(["demo_nothing", "DEMO_X_*", "ctrl"]);
    expect(picked.macros).toEqual(["DEMO_F_EDID"]);
  });

  it("selects nothing from an empty header", () => {
    const empty = extractCHeader("");
    expect(pick([], empty)).toEqual({ ...NONE, total: 0 });
    const unknown = { ...NONE, unmatched: ["A"], total: 0 };
    expect(pick(["A"], empty)).toEqual(unknown);
  });

  it("reads a header of many structs with one name in linear time", () => {
    const text = "struct s { int a; };\n".repeat(20_000);
    const picked = pick(["s"], extractCHeader(text));
    expect(picked.structs).toHaveLength(20_000);
    expect(picked.total).toBe(20_000);
  });
});
