import { describe, expect, it } from "vitest";

import { extractCHeader } from "./inventionCHeader.js";
import { registerMapDraft } from "./inventionRegisterMapDraft.js";
import { parseRegisterMap } from "./inventionRegisterMap.js";

const SOURCE = "refs/demo.h";

/** A header that holds every case the draft meets: defines with and without a value, a function-like macro, an enum, a negative value, a lower-case macro, a name twice, and two structures. */
const HEADER = [
  "#ifndef DEMO_REGS_H",
  "#define DEMO_REGS_H",
  "#define DEMO_CMD_GET 0x0100",
  "#define DEMO_CMD_PUT (0x0200 | 1)",
  "#define DEMO_FLAG_ON 1",
  "#define DEMO_BARE",
  "#define DEMO_NEG (-1)",
  "#define demo_lower 5",
  "#define DEMO_SAME 7",
  "#define DEMO_SAME 7",
  "#define DEMO_CAP_VER(x) ((x >> 16) & 0xf)",
  "enum demo_cmd {",
  "\tDEMO_CMD_GET_DISPLAY_INFO = 0x100,",
  "\tDEMO_CMD_RESOURCE_CREATE_2D,",
  "};",
  "struct demo_hdr {",
  "\t__le32 type;",
  "\t__le32 flags;",
  "};",
  "union demo_sel {",
  "\t__le32 size;",
  "};",
].join("\n");

const facts = extractCHeader(HEADER);

const DRAFT = `# Draft from ${SOURCE}: review every line. A line that is a register offset becomes a reg record: reg <NAME> <offset> <width> <access> @ ${SOURCE}.`;

/** The skip line of the lower-case macro, whose group the map format refuses. */
const LOWER =
  '# skipped demo_lower: GROUP "demo" must be an upper-case C name of at most 64 characters: a letter, then letters, digits and _';

const structComment = (name: string, line: number, members: number): string =>
  `# struct ${name} at ${SOURCE}:${line} has ${members} members: write struct and member records by hand, or keep the host test that includes the header`;

describe("registerMapDraft", () => {
  it("drafts one value record per constant with a value, in the order of their lines", () => {
    const draft = registerMapDraft(facts, { device: "demo", source: SOURCE });
    expect(draft.text.split("\n")).toEqual([
      DRAFT,
      "device demo",
      "value DEMO CMD_GET 0x100 @ refs/demo.h:3",
      "value DEMO CMD_PUT 0x201 @ refs/demo.h:4",
      "value DEMO FLAG_ON 0x1 @ refs/demo.h:5",
      "# skipped DEMO_NEG: the value is negative",
      LOWER,
      "value DEMO SAME 0x7 @ refs/demo.h:9",
      "# skipped DEMO_SAME: the same group and name was given before",
      "value DEMO CMD_GET_DISPLAY_INFO 0x100 @ refs/demo.h:12",
      "value DEMO CMD_RESOURCE_CREATE_2D 0x101 @ refs/demo.h:12",
      structComment("demo_hdr", 16, 2),
      structComment("demo_sel", 20, 1),
      "",
    ]);
    expect(draft.values).toBe(6);
    expect(draft.skipped).toBe(3);
    expect(draft.structs).toBe(2);
  });

  it("cuts strip from the names and keeps the group and name of the cut", () => {
    const draft = registerMapDraft(facts, {
      device: "demo",
      source: SOURCE,
      strip: "DEMO_",
    });
    expect(draft.text.split("\n")).toEqual([
      DRAFT,
      "device demo",
      "value CMD GET 0x100 @ refs/demo.h:3",
      "value CMD PUT 0x201 @ refs/demo.h:4",
      "value FLAG ON 0x1 @ refs/demo.h:5",
      "# skipped DEMO_NEG: the value is negative",
      LOWER,
      "value VALUE SAME 0x7 @ refs/demo.h:9",
      "# skipped DEMO_SAME: the same group and name was given before",
      "value CMD GET_DISPLAY_INFO 0x100 @ refs/demo.h:12",
      "value CMD RESOURCE_CREATE_2D 0x101 @ refs/demo.h:12",
      structComment("demo_hdr", 16, 2),
      structComment("demo_sel", 20, 1),
      "",
    ]);
    expect(draft.values).toBe(6);
    expect(draft.skipped).toBe(3);
  });

  it("passes over a constant whose name starts with none of names", () => {
    const draft = registerMapDraft(facts, {
      device: "demo",
      source: SOURCE,
      names: ["DEMO_CMD_"],
    });
    expect(draft.text.split("\n")).toEqual([
      DRAFT,
      "device demo",
      "value DEMO CMD_GET 0x100 @ refs/demo.h:3",
      "value DEMO CMD_PUT 0x201 @ refs/demo.h:4",
      "value DEMO CMD_GET_DISPLAY_INFO 0x100 @ refs/demo.h:12",
      "value DEMO CMD_RESOURCE_CREATE_2D 0x101 @ refs/demo.h:12",
      structComment("demo_hdr", 16, 2),
      structComment("demo_sel", 20, 1),
      "",
    ]);
    expect(draft.values).toBe(4);
    expect(draft.skipped).toBe(0);
    expect(draft.structs).toBe(2);
  });

  it("writes the prefix record after the device record when prefix is given", () => {
    const draft = registerMapDraft(facts, {
      device: "demo",
      source: SOURCE,
      prefix: "DEMO",
    });
    const lines = draft.text.split("\n");
    expect(lines[1]).toBe("device demo");
    expect(lines[2]).toBe("prefix DEMO");
  });

  it("drafts only the head and the structure comments when no constant is kept", () => {
    const draft = registerMapDraft(facts, {
      device: "demo",
      source: SOURCE,
      names: ["NOTHING_"],
    });
    expect(draft.values).toBe(0);
    expect(draft.skipped).toBe(0);
    expect(draft.text.split("\n")).toEqual([
      DRAFT,
      "device demo",
      structComment("demo_hdr", 16, 2),
      structComment("demo_sel", 20, 1),
      "",
    ]);
  });

  it("drafts a map that parses, with every value citing its header line", () => {
    const draft = registerMapDraft(facts, { device: "demo", source: SOURCE });
    const parsed = parseRegisterMap(draft.text, "demo.regs");
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value.values.map((value) => value.source)).toEqual([
      "refs/demo.h:3",
      "refs/demo.h:4",
      "refs/demo.h:5",
      "refs/demo.h:9",
      "refs/demo.h:12",
      "refs/demo.h:12",
    ]);
    expect(parsed.value.values[0]).toEqual({
      group: "DEMO",
      name: "CMD_GET",
      value: 256n,
      source: "refs/demo.h:3",
      line: 3,
    });
    expect(parsed.value.device).toBe("demo");
    expect(parsed.value.prefix).toBe("DEMO");
  });
});
