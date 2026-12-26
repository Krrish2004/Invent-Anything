import { describe, expect, it } from "vitest";

import {
  emptyMapDraft,
  readSourced,
  shapeProblem,
} from "./inventionRegisterMapRecord.js";

describe("shapeProblem", () => {
  it("shows the usage of a record and quotes the line", () => {
    expect(shapeProblem("reg", "reg X 0 32")).toBe(
      'expected "reg <NAME> <offset> <width> <access> @ <source>" but the line is "reg X 0 32"',
    );
  });
});

describe("emptyMapDraft", () => {
  it("starts empty and shares one declared map with the struct draft", () => {
    const draft = emptyMapDraft();
    expect(draft.registers).toHaveLength(0);
    expect(draft.values).toHaveLength(0);
    expect(draft.structDraft.structs.size).toBe(0);
    expect(draft.structDraft.declared).toBe(draft.declared);
  });
});

describe("readSourced", () => {
  it("reads a register into the draft", () => {
    const draft = emptyMapDraft();
    expect(
      readSourced(draft, "reg", "reg STATUS 0x10 32 ro @ s:1", 1),
    ).toBeUndefined();
    expect(draft.registers[0]?.name).toBe("STATUS");
    expect(draft.registers[0]?.offset).toBe(16);
  });

  it("reads a value into the draft", () => {
    const draft = emptyMapDraft();
    expect(
      readSourced(draft, "value", "value CMD GET 1 @ s:1", 1),
    ).toBeUndefined();
    expect(draft.values[0]?.value).toBe(1n);
  });

  it("refuses a record of the wrong shape and a missing source", () => {
    const draft = emptyMapDraft();
    expect(readSourced(draft, "reg", "reg X 0 32", 1)).toContain("expected");
    expect(readSourced(draft, "reg", "reg X 0 8 ro", 1)).toContain("no source");
  });
});
