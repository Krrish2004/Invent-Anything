import { describe, expect, it } from "vitest";

import { parseRegisterMap } from "./inventionRegisterMap.js";

const FILE = "refs/map.regs";

const parsed = (text: string) => {
  const result = parseRegisterMap(text, FILE);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const errorOf = (text: string): string => {
  const result = parseRegisterMap(text, FILE);
  if (result.ok) throw new Error("the map was parsed");
  return result.error;
};

/** The error of a map whose third record is `line`, after the `refs/map.regs:3: ` prefix. */
const errorAt3 = (line: string): string => {
  const error = errorOf(`device vgpu\nprefix VGPU\n${line}\n`);
  const prefix = `${FILE}:3: `;
  if (!error.startsWith(prefix)) throw new Error(`not line 3: ${error}`);
  return error.slice(prefix.length);
};

describe("parseRegisterMap reads a map", () => {
  it("reads every record kind into the map, in file order", () => {
    const text = [
      "device vgpu",
      "prefix VGPU",
      "reg STATUS 0x10 32 ro @ refs/v.h:1",
      "field STATUS READY 0 3 @ refs/v.h:2",
      "value CMD GET 1 @ refs/v.h:3",
      "struct hdr 4 @ refs/v.h:4",
      "member hdr x 0 u32 @ refs/v.h:5",
    ].join("\n");
    expect(parsed(text)).toStrictEqual({
      device: "vgpu",
      prefix: "VGPU",
      registers: [
        {
          name: "STATUS",
          offset: 16,
          width: 32,
          access: "ro",
          source: "refs/v.h:1",
          line: 3,
          fields: [
            { name: "READY", lsb: 0, msb: 3, source: "refs/v.h:2", line: 4 },
          ],
        },
      ],
      values: [
        { group: "CMD", name: "GET", value: 1n, source: "refs/v.h:3", line: 5 },
      ],
      structs: [
        {
          name: "hdr",
          size: 4,
          source: "refs/v.h:4",
          line: 6,
          members: [
            {
              name: "x",
              offset: 0,
              type: "u32",
              count: 1,
              source: "refs/v.h:5",
              line: 7,
            },
          ],
        },
      ],
    });
  });

  it("ignores comments, blank lines, tabs between words and CRLF ends", () => {
    const text =
      "\r\n# a comment\r\n\r\n\tdevice\tvgpu\r\n\treg\tSTATUS\t0x10\t32\tro\t@ refs/v.h:9\r\n";
    const map = parsed(text);
    expect(map.device).toBe("vgpu");
    expect(map.prefix).toBe("VGPU");
    expect(map.registers).toHaveLength(1);
    expect(map.registers[0]).toStrictEqual({
      name: "STATUS",
      offset: 16,
      width: 32,
      access: "ro",
      source: "refs/v.h:9",
      line: 5,
      fields: [],
    });
  });

  it("reads hexadecimal and decimal numbers, and a value above 32 bits", () => {
    const text = [
      "device ser",
      "reg A 0 8 ro @ s:1",
      "reg B 16 8 rw @ s:2",
      "value BIG N 0x100000000 @ s:3",
      "value SMALL N 7 @ s:4",
    ].join("\n");
    const map = parsed(text);
    expect(map.registers[0]?.offset).toBe(0);
    expect(map.registers[1]?.offset).toBe(16);
    expect(map.values[0]?.value).toBe(4294967296n);
    expect(map.values[1]?.value).toBe(7n);
  });

  it("takes the device name in upper case as the prefix without a prefix record", () => {
    const map = parsed("device ser0\nreg A 0 8 ro @ s:1\n");
    expect(map.prefix).toBe("SER0");
  });

  it("reads a struct whose member is a nested struct type with a count", () => {
    const text = [
      "device vgpu",
      "struct rgb 3 @ s:1",
      "member rgb r 0 u8 @ s:2",
      "member rgb g 1 u8 @ s:3",
      "member rgb b 2 u8 @ s:4",
      "struct pix 6 @ s:5",
      "member pix pair 0 rgbx2 @ s:6",
    ].join("\n");
    const map = parsed(text);
    expect(map.structs[1]?.members[0]).toStrictEqual({
      name: "pair",
      offset: 0,
      type: "rgb",
      count: 2,
      source: "s:6",
      line: 7,
    });
  });
});

describe("parseRegisterMap refuses a bad record", () => {
  it("names the file and the line of the first bad record", () => {
    expect(errorOf("reg A 0 8 ro @ s\n")).toBe(
      "refs/map.regs:1: the first record must be device <name>",
    );
    expect(errorOf("device vgpu\nreg X 0 8\n")).toBe(
      'refs/map.regs:2: expected "reg <NAME> <offset> <width> <access> @ <source>" but the line is "reg X 0 8"',
    );
  });

  it("refuses a first record that is not device", () => {
    expect(errorOf("reg A 0 8 ro @ s\n")).toBe(
      "refs/map.regs:1: the first record must be device <name>",
    );
    expect(errorOf("prefix A\n")).toMatch(
      /^refs\/map\.regs:1: the first record must be device/u,
    );
  });

  it("refuses prefix twice and a prefix that is not right after device", () => {
    expect(errorOf("device a\nprefix A\nprefix B\nreg X 0 8 ro @ s\n")).toBe(
      "refs/map.regs:3: prefix is given twice (first on line 2)",
    );
    expect(
      errorOf("device a\nreg X 0 8 ro @ s\nprefix A\nreg Y 0 8 ro @ s\n"),
    ).toBe("refs/map.regs:3: prefix must come right after the device record");
  });

  it("refuses an unknown record, naming the seven kinds", () => {
    expect(errorAt3("pixl 1 1")).toBe(
      'unknown record "pixl": write one of device, prefix, reg, field, value, struct, member',
    );
  });

  it("shows the usage of a record of the wrong shape", () => {
    expect(errorAt3("reg X 0 32")).toBe(
      'expected "reg <NAME> <offset> <width> <access> @ <source>" but the line is "reg X 0 32"',
    );
    expect(errorAt3("device")).toContain("expected");
  });

  it("refuses a missing or empty source", () => {
    expect(errorAt3("reg X 0 8 ro")).toBe(
      "the record has no source: end it with @ <source>",
    );
    expect(errorAt3("reg X 0 8 ro @")).toBe(
      "the record has no source: end it with @ <source>",
    );
  });

  it("refuses a source over 200 characters or holding a C comment marker", () => {
    expect(errorAt3(`reg X 0 8 ro @ ${"a".repeat(201)}`)).toBe(
      "the source is longer than 200 characters",
    );
    expect(errorAt3("reg X 0 8 ro @ a /* b */ c")).toBe(
      "the source holds a C comment marker",
    );
  });

  it("refuses a name outside its rule", () => {
    expect(errorAt3("reg x 0 8 ro @ s")).toContain("register name");
    expect(errorOf("device VGPU\n")).toContain("device name");
    expect(errorOf("device a\nprefix a\nreg X 0 8 ro @ s\n")).toContain(
      "prefix",
    );
    expect(errorAt3("struct 4hdr 4 @ s")).toContain("struct name");
  });

  it("refuses a C keyword as a name", () => {
    expect(errorOf("device struct\n")).toContain(
      "device name struct is a C keyword",
    );
    expect(errorOf("device a\nstruct int 4 @ s\n")).toContain(
      "struct name int is a C keyword",
    );
    expect(
      errorOf("device a\nstruct h 4 @ s\nmember h if 0 u32 @ s\n"),
    ).toContain("member name if is a C keyword");
  });

  it("refuses a number that is not decimal or hex, or is too large", () => {
    expect(errorAt3("reg X 0x 8 ro @ s")).toContain("is not a number");
    expect(errorAt3("reg X 007 8 ro @ s")).toContain("is not a number");
    expect(errorAt3("value G N 18446744073709551616 @ s")).toContain(
      "is above 64 bits",
    );
  });

  it("refuses a width or access outside its set", () => {
    expect(errorAt3("reg X 0 12 ro @ s")).toContain("must be 8, 16, 32 or 64");
    expect(errorAt3("reg X 0 8 rx @ s")).toContain("must be ro, wo or rw");
    expect(errorAt3("reg X 0 constructor ro @ s")).toContain(
      "must be 8, 16, 32 or 64",
    );
    expect(errorAt3("reg X 0 8 toString @ s")).toContain(
      "must be ro, wo or rw",
    );
  });

  it("refuses a name given twice in its own kind", () => {
    expect(errorOf("device a\nreg X 0 8 ro @ s\nreg X 0 8 ro @ s\n")).toContain(
      "register X is declared twice (first on line 2)",
    );
    expect(
      errorOf(
        "device a\nreg X 0 8 ro @ s\nfield X F 0 0 @ s\nfield X F 1 1 @ s\n",
      ),
    ).toContain("field F of X is declared twice");
    expect(errorOf("device a\nvalue G N 1 @ s\nvalue G N 2 @ s\n")).toContain(
      "value G N is declared twice",
    );
    expect(errorOf("device a\nstruct h 4 @ s\nstruct h 4 @ s\n")).toContain(
      "struct h is declared twice (first on line 2)",
    );
    expect(
      errorOf(
        "device a\nstruct h 4 @ s\nmember h x 0 u32 @ s\nmember h x 1 u8 @ s\n",
      ),
    ).toContain("member x of h is declared twice");
  });

  it("refuses a field of a register that is not declared or outside its width", () => {
    expect(errorOf("device a\nfield X F 0 0 @ s\n")).toContain(
      "no earlier line declares the register",
    );
    expect(
      errorOf("device a\nreg X 0 8 ro @ s\nfield X F 0 8 @ s\n"),
    ).toContain("outside the 8-bit register X");
    expect(
      errorOf("device a\nreg X 0 8 ro @ s\nfield X F 3 1 @ s\n"),
    ).toContain("has lsb 3 above msb 1");
  });

  it("refuses a member of a struct that is not declared", () => {
    expect(errorOf("device a\nmember h x 0 u32 @ s\n")).toContain(
      "no earlier line declares the struct",
    );
  });

  it("refuses a member type that is no scalar nor an earlier struct", () => {
    expect(
      errorOf("device a\nstruct h 4 @ s\nmember h x 0 u5 @ s\n"),
    ).toContain("must be u8, u16, u32, u64 or the name of an earlier struct");
  });

  it("refuses a struct as its own member and a type declared after its owner", () => {
    expect(errorOf("device a\nstruct h 4 @ s\nmember h h 0 h @ s\n")).toContain(
      "cannot be its own member",
    );
    expect(
      errorOf("device a\nstruct h 8 @ s\nstruct t 4 @ s\nmember h x 0 t @ s\n"),
    ).toContain("is declared after struct h");
  });
});

describe("parseRegisterMap refuses ambiguous struct and type names", () => {
  it("refuses a struct named like a scalar member type", () => {
    expect(errorOf("device a\nstruct u8 4 @ s\n")).toContain(
      "struct name u8 is a member type",
    );
  });

  it("refuses a type word that reads as a struct and as a counted struct", () => {
    expect(
      errorOf(
        "device a\nstruct rgb 3 @ s\nstruct rgbx2 6 @ s\nstruct h 6 @ s\nmember h x 0 rgbx2 @ s\n",
      ),
    ).toContain("rename the struct");
  });
});

describe("parseRegisterMap refuses a bad layout", () => {
  it("refuses a struct with no member", () => {
    expect(errorOf("device a\nstruct h 4 @ s\n")).toBe(
      "refs/map.regs:2: struct h has no member",
    );
  });

  it("refuses a gap before a member", () => {
    expect(
      errorOf(
        "device a\nstruct h 8 @ s\nmember h x 0 u32 @ s\nmember h y 6 u8 @ s\n",
      ),
    ).toBe(
      "refs/map.regs:4: struct h has a gap of 2 bytes before y: add a pad member",
    );
  });

  it("refuses a member that overlaps the one before it", () => {
    expect(
      errorOf(
        "device a\nstruct h 8 @ s\nmember h x 0 u32 @ s\nmember h y 2 u8 @ s\n",
      ),
    ).toContain("overlaps");
  });

  it("refuses members that do not end at the size", () => {
    expect(errorOf("device a\nstruct h 8 @ s\nmember h x 0 u32 @ s\n")).toBe(
      "refs/map.regs:2: struct h has a gap of 4 bytes after x, its last member: add a pad member",
    );
    expect(
      errorOf("device a\nstruct h 2 @ s\nmember h x 0 u32 @ s\n"),
    ).toContain("overlaps the end of the struct");
  });

  it("refuses a misaligned member and a misaligned struct size", () => {
    expect(
      errorOf(
        "device a\nstruct h 8 @ s\nmember h x 0 u8 @ s\nmember h y 1 u32 @ s\n",
      ),
    ).toContain("needs a packed layout");
    expect(
      errorOf(
        "device a\nstruct h 6 @ s\nmember h x 0 u32 @ s\nmember h y 4 u8 @ s\nmember h z 5 u8 @ s\n",
      ),
    ).toContain("no multiple of its alignment");
  });

  it("refuses a map that declares nothing", () => {
    for (const text of [
      "",
      "\n\n",
      "# only a comment\n",
      "device a\n",
      "device a\nprefix A\n",
    ])
      expect(errorOf(text)).toBe("refs/map.regs: the map declares nothing");
  });
});
