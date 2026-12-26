import { describe, expect, it } from "vitest";

import {
  auditLiterals,
  isHardwareSourcePath,
  LITERAL_AUDIT_LISTED,
  literalAuditSentence,
  type LiteralFinding,
} from "./inventionLiteralAudit.js";

const REFS: ReadonlyMap<string, number> = new Map([["refs/x.h", 10]]);

const audit = (
  text: string,
  references: ReadonlyMap<string, number> = REFS,
): LiteralFinding[] => auditLiterals({ path: "arch/x.c", text, references });

describe("hex literals in code and in defines", () => {
  it("flags a hex literal of three digits in code and in a define", () => {
    expect(audit("int x = 0x123;\n#define Y 0x456;\n")).toEqual([
      { path: "arch/x.c", line: 1, literal: "0x123", kind: "hex" },
      { path: "arch/x.c", line: 2, literal: "0x456", kind: "hex" },
    ]);
  });

  it("leaves a hex literal of two digits alone", () => {
    expect(audit("int x = 0xff;")).toEqual([]);
  });

  it("leaves the all-ones masks alone", () => {
    const text = [
      "uint32_t a = 0xfff;",
      "uint32_t b = 0xffff;",
      "uint32_t c = 0xffffffff;",
      "uint32_t d = 0x0fff;",
      "uint32_t e = 0x1ff;",
      "uint32_t f = 0x7fff;",
    ].join("\n");
    expect(audit(text)).toEqual([]);
  });

  it("flags a three-digit hex that is no mask", () => {
    expect(audit("uint32_t a = 0x1fe;\nuint32_t b = 0x1f0;")).toEqual([
      { path: "arch/x.c", line: 1, literal: "0x1fe", kind: "hex" },
      { path: "arch/x.c", line: 2, literal: "0x1f0", kind: "hex" },
    ]);
  });

  it("flags a hex literal with a u or l suffix", () => {
    expect(audit("uint32_t a = 0x123u;\nuint32_t b = 0x456ul;\n")).toEqual([
      { path: "arch/x.c", line: 1, literal: "0x123u", kind: "hex" },
      { path: "arch/x.c", line: 2, literal: "0x456ul", kind: "hex" },
    ]);
  });

  it("flags an uppercase 0X literal and leaves a lone binary literal alone", () => {
    expect(audit("x = 0X123;\ny = 0B1010;\n")).toEqual([
      { path: "arch/x.c", line: 1, literal: "0X123", kind: "hex" },
    ]);
  });
});

describe("literals that are not code", () => {
  it("leaves literals in strings, character literals and comments alone", () => {
    const text = [
      'const char *s = "0x1234";',
      "char c = '9';",
      "int x = 1; // 0x5678",
      "/* 0x9abc",
      "   0xdef0 */",
    ].join("\n");
    expect(audit(text)).toEqual([]);
  });

  it("skips an include line but audits a define", () => {
    expect(audit('#include "regs.h"\n#define REG 0x100')).toEqual([
      { path: "arch/x.c", line: 2, literal: "0x100", kind: "hex" },
    ]);
  });

  it("leaves the literal of a string spliced across a line break alone", () => {
    expect(audit('#define MSG "abc\\\n0x123 def"\n')).toEqual([]);
  });
});

describe("arguments of a hardware helper", () => {
  it("flags integer arguments above 1 and leaves 0, 1 and names alone", () => {
    const text = [
      "outb(0x378, 200);",
      "inb(0);",
      "inb(1);",
      "outb(port, value);",
      "inw(0x1f, 0);",
    ].join("\n");
    expect(audit(text)).toEqual([
      { path: "arch/x.c", line: 1, literal: "0x378", kind: "helper_argument" },
      { path: "arch/x.c", line: 1, literal: "200", kind: "helper_argument" },
      { path: "arch/x.c", line: 5, literal: "0x1f", kind: "helper_argument" },
    ]);
  });

  it("reports a literal that is both a hex fact and a helper argument once", () => {
    expect(audit("outb(0xABCD, 0);")).toEqual([
      { path: "arch/x.c", line: 1, literal: "0xABCD", kind: "helper_argument" },
    ]);
  });

  it("flags the arguments of rdmsr, wrmsr and mmio_write32, and leaves io_wait alone", () => {
    const text = [
      "rdmsr(0xc0000080, 0);",
      "mmio_write32(0x1000, 2);",
      "wrmsr(0x10, 3);",
      "io_wait();",
    ].join("\n");
    expect(audit(text)).toEqual([
      {
        path: "arch/x.c",
        line: 1,
        literal: "0xc0000080",
        kind: "helper_argument",
      },
      { path: "arch/x.c", line: 2, literal: "0x1000", kind: "helper_argument" },
      { path: "arch/x.c", line: 2, literal: "2", kind: "helper_argument" },
      { path: "arch/x.c", line: 3, literal: "0x10", kind: "helper_argument" },
      { path: "arch/x.c", line: 3, literal: "3", kind: "helper_argument" },
    ]);
  });
});

describe("markers that source a literal", () => {
  it("takes each marker in a comment on the line of the literal", () => {
    const text = [
      "int a = 0x123; /* refs/x.h:5 */",
      "int b = 0x123; // from the brief",
      "int c = 0x123; /* not a device fact */",
    ].join("\n");
    expect(audit(text)).toEqual([]);
  });

  it("takes a citation written with a ./ prefix", () => {
    expect(audit("int a = 0x123; /* ./refs/x.h:5 */")).toEqual([]);
  });

  it("takes the word markers in a line comment and a block comment", () => {
    const text = [
      "int a = 0x111; // from the brief",
      "int b = 0x222; /* from the brief */",
      "int c = 0x333; // not a device fact",
      "int d = 0x444; /* not a device fact */",
    ].join("\n");
    expect(audit(text)).toEqual([]);
  });

  it("does not carry a marker on one line to the next", () => {
    expect(audit("int a = 0x111; // from the brief\nint b = 0x222;")).toEqual([
      { path: "arch/x.c", line: 2, literal: "0x222", kind: "hex" },
    ]);
  });

  it("covers a block of defines after a comment-only citation up to a blank line", () => {
    const text = [
      "/* refs/x.h:5 */",
      "#define A 0x111",
      "#define B 0x222",
      "#define C 0x333",
      "",
      "#define D 0x444",
    ].join("\n");
    expect(audit(text)).toEqual([
      { path: "arch/x.c", line: 6, literal: "0x444", kind: "hex" },
    ]);
  });

  it("keeps a marker's cover over the lines of a spliced string", () => {
    const text = [
      "/* from the brief */",
      '#define BANNER "IA v20 \\',
      'literal audit"',
      "#define CMD 0x378",
    ].join("\n");
    expect(audit(text)).toEqual([]);
  });

  it("keeps a marker's cover over a line that holds only a string", () => {
    const text = [
      "/* from the brief */",
      '"lone string"',
      "#define CMD 0x378",
    ].join("\n");
    expect(audit(text)).toEqual([]);
  });

  it("takes a range citation as a marker", () => {
    expect(audit("/* refs/x.h:5-8 */\n#define A 0x111")).toEqual([]);
  });

  it("audits a CRLF file as an LF file", () => {
    const lf = audit("int a = 0x123;\nint b = 0x456;\n");
    const crlf = audit("int a = 0x123;\r\nint b = 0x456;\r\n");
    expect(crlf).toEqual(lf);
    expect(lf).toHaveLength(2);
  });
});

describe("citations that do not hold", () => {
  it("reports a missing file and a line past the end, and still flags the literal", () => {
    const text = [
      "int a = 0x123; /* refs/missing.h:5 */",
      "int b = 0x123; /* refs/x.h:99 */",
    ].join("\n");
    expect(audit(text)).toEqual([
      { path: "arch/x.c", line: 1, literal: "0x123", kind: "hex" },
      {
        path: "arch/x.c",
        line: 1,
        literal: "refs/missing.h:5",
        kind: "bad_citation",
        detail: "refs/missing.h is not a reference file of the workspace",
      },
      { path: "arch/x.c", line: 2, literal: "0x123", kind: "hex" },
      {
        path: "arch/x.c",
        line: 2,
        literal: "refs/x.h:99",
        kind: "bad_citation",
        detail: "refs/x.h has 10 lines",
      },
    ]);
  });

  it("reports a range citation past the end as bad and flags the literal below", () => {
    expect(audit("/* refs/x.h:5-99 */\n#define A 0x111")).toEqual([
      {
        path: "arch/x.c",
        line: 1,
        literal: "refs/x.h:5-99",
        kind: "bad_citation",
        detail: "refs/x.h has 10 lines",
      },
      { path: "arch/x.c", line: 2, literal: "0x111", kind: "hex" },
    ]);
  });

  it("takes no citation from inside a longer path", () => {
    expect(audit("int a = 0x123; /* src/refs/x.h:5 */")).toEqual([
      { path: "arch/x.c", line: 1, literal: "0x123", kind: "hex" },
    ]);
  });

  it("reports a line below one and a range that runs back as bad", () => {
    const text = [
      "int a = 0x123; /* refs/x.h:0 */",
      "int b = 0x123; /* refs/x.h:8-5 */",
    ].join("\n");
    expect(audit(text)).toEqual([
      { path: "arch/x.c", line: 1, literal: "0x123", kind: "hex" },
      {
        path: "arch/x.c",
        line: 1,
        literal: "refs/x.h:0",
        kind: "bad_citation",
        detail: "refs/x.h has 10 lines",
      },
      { path: "arch/x.c", line: 2, literal: "0x123", kind: "hex" },
      {
        path: "arch/x.c",
        line: 2,
        literal: "refs/x.h:8-5",
        kind: "bad_citation",
        detail: "refs/x.h has 10 lines",
      },
    ]);
  });
});

describe("the order of the findings", () => {
  it("reports them in line order and column order within a line", () => {
    const findings = audit("int a = 0x111; int b = 0x222;\nint c = 0x333;");
    expect(findings.map((f) => [f.line, f.literal])).toEqual([
      [1, "0x111"],
      [1, "0x222"],
      [2, "0x333"],
    ]);
  });
});

describe("isHardwareSourcePath", () => {
  it("takes a .c or .h file under arch/ or drivers/ at the root", () => {
    expect(isHardwareSourcePath("arch/x.c")).toBe(true);
    expect(isHardwareSourcePath("arch/x.h")).toBe(true);
    expect(isHardwareSourcePath("drivers/y.c")).toBe(true);
    expect(isHardwareSourcePath("drivers/y.h")).toBe(true);
    expect(isHardwareSourcePath("./arch/x.c")).toBe(true);
  });

  it("leaves other paths alone", () => {
    expect(isHardwareSourcePath("src/arch/x.c")).toBe(false);
    expect(isHardwareSourcePath("arch/x.S")).toBe(false);
    expect(isHardwareSourcePath("arch")).toBe(false);
    expect(isHardwareSourcePath("archives/x.c")).toBe(false);
    expect(isHardwareSourcePath("drivers")).toBe(false);
    expect(isHardwareSourcePath("src/x.c")).toBe(false);
  });
});

describe("literalAuditSentence", () => {
  const TAIL =
    " Take each value from a generated header under refs/gen/, or put a comment with its source on the line: refs/<file>:<line>, from the brief, or not a device fact.";

  it("lists five before it says how many more", () => {
    expect(LITERAL_AUDIT_LISTED).toBe(5);
  });

  it("says nothing for no finding", () => {
    expect(literalAuditSentence([])).toBeUndefined();
  });

  it("says one sentence for one finding", () => {
    const findings: LiteralFinding[] = [
      { path: "arch/x.c", line: 3, literal: "0x123", kind: "hex" },
    ];
    expect(literalAuditSentence(findings)).toBe(
      "1 literal(s) in driver code name no source: arch/x.c:3 0x123" + TAIL,
    );
  });

  it("says a bad citation as cites", () => {
    const findings: LiteralFinding[] = [
      {
        path: "arch/x.c",
        line: 2,
        literal: "refs/x.h:5",
        kind: "bad_citation",
        detail: "refs/x.h is not a reference file of the workspace",
      },
    ];
    expect(literalAuditSentence(findings)).toBe(
      "1 literal(s) in driver code name no source: arch/x.c:2 cites refs/x.h:5: refs/x.h is not a reference file of the workspace" +
        TAIL,
    );
  });

  it("lists five findings and no more for five", () => {
    const findings: LiteralFinding[] = [1, 2, 3, 4, 5].map((n) => ({
      path: "arch/x.c",
      line: n,
      literal: `0x${n}0${n}`,
      kind: "hex" as const,
    }));
    const listed = findings
      .map((f) => `${f.path}:${f.line} ${f.literal}`)
      .join(", ");
    expect(literalAuditSentence(findings)).toBe(
      `5 literal(s) in driver code name no source: ${listed}` + TAIL,
    );
  });

  it("lists the first five and the count of the rest for seven", () => {
    const findings: LiteralFinding[] = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      path: "arch/x.c",
      line: n,
      literal: `0x${n}0${n}`,
      kind: "hex" as const,
    }));
    const listed = findings
      .slice(0, LITERAL_AUDIT_LISTED)
      .map((f) => `${f.path}:${f.line} ${f.literal}`)
      .join(", ");
    expect(literalAuditSentence(findings)).toBe(
      `7 literal(s) in driver code name no source: ${listed} and 2 more` + TAIL,
    );
  });
});
