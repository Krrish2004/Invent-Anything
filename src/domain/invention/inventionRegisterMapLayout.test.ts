import { describe, expect, it } from "vitest";

import {
  registerMapLayoutProblem,
  type MapMember,
  type MapStruct,
} from "./inventionRegisterMapLayout.js";

interface MemberOver {
  readonly count?: number;
  readonly line?: number;
}

const member = (
  name: string,
  offset: number,
  type: string,
  over: MemberOver = {},
): MapMember => ({
  name,
  offset,
  type,
  count: over.count ?? 1,
  source: "s",
  line: over.line ?? 1,
});

const struct = (
  name: string,
  size: number,
  members: readonly MapMember[],
  line = 1,
): MapStruct => ({ name, size, source: "s", line, members });

/** The message of the first layout problem of one struct, or undefined when it holds. */
const problemOf = (structs: readonly MapStruct[]): string | undefined =>
  registerMapLayoutProblem(structs)?.message;

describe("registerMapLayoutProblem", () => {
  it("accepts members that tile the struct from 0 to its size", () => {
    expect(
      problemOf([
        struct("hdr", 12, [
          member("a", 0, "u32"),
          member("b", 4, "u8", { count: 3 }),
          member("c", 7, "u8", { count: 5 }),
        ]),
      ]),
    ).toBeUndefined();
  });

  it("refuses a struct with no member", () => {
    expect(problemOf([struct("hdr", 4, [])])).toBe("struct hdr has no member");
  });

  it("refuses a gap before a member", () => {
    expect(
      problemOf([
        struct("hdr", 8, [
          member("a", 0, "u32"),
          member("b", 6, "u8", { line: 2 }),
        ]),
      ]),
    ).toBe("struct hdr has a gap of 2 bytes before b: add a pad member");
  });

  it("refuses a member that overlaps the one before it", () => {
    expect(
      problemOf([
        struct("hdr", 8, [
          member("a", 0, "u32"),
          member("b", 2, "u8", { line: 2 }),
        ]),
      ]),
    ).toContain("overlaps");
  });

  it("refuses members that end before or past the size", () => {
    expect(problemOf([struct("hdr", 8, [member("a", 0, "u32")])])).toBe(
      "struct hdr has a gap of 4 bytes after a, its last member: add a pad member",
    );
    expect(problemOf([struct("hdr", 2, [member("a", 0, "u32")])])).toContain(
      "overlaps the end of the struct",
    );
  });

  it("refuses a member whose offset is no multiple of its alignment", () => {
    expect(
      problemOf([
        struct("hdr", 8, [
          member("a", 0, "u8"),
          member("b", 1, "u32", { line: 2 }),
        ]),
      ]),
    ).toContain("needs a packed layout");
  });

  it("refuses a struct whose size is no multiple of its alignment", () => {
    expect(
      problemOf([
        struct("hdr", 6, [
          member("a", 0, "u32"),
          member("b", 4, "u8"),
          member("c", 5, "u8", { line: 3 }),
        ]),
      ]),
    ).toContain("no multiple of its alignment");
  });

  it("aligns a struct member to the largest alignment of the nested struct", () => {
    const inner = struct("inner", 4, [member("x", 0, "u32")]);
    // outer places inner at offset 4: a multiple of inner's alignment 4, so it holds.
    expect(
      problemOf([
        inner,
        struct("outer", 8, [member("a", 0, "u32"), member("b", 4, "inner")]),
      ]),
    ).toBeUndefined();
    // inner at offset 1 (right after a u8) is not a multiple of 4: a packed layout is needed.
    expect(
      problemOf([
        inner,
        struct("outer", 8, [member("a", 0, "u8"), member("b", 1, "inner")]),
      ]),
    ).toContain("needs a packed layout");
  });

  it("reports the line that carries the fault", () => {
    const problem = registerMapLayoutProblem([
      struct("hdr", 8, [
        member("a", 0, "u32"),
        member("b", 6, "u8", { line: 7 }),
      ]),
    ]);
    expect(problem?.line).toBe(7);
  });
});
