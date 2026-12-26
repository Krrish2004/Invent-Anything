import { describe, expect, it } from "vitest";

import {
  MANIFEST_MAX_ENTRIES,
  manifestProblems,
  parseDiffManifest,
  type DiffManifest,
} from "./inventionDiffManifest.js";

// The report text has its own file: inventionDiffManifest.report.test.ts.

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "0123456789abcdef".repeat(4);
const BAD_LINE = "is not a sha256 sum, two spaces and a path";
/** The byte order mark a Windows editor may put in front of a file. */
const MARK = String.fromCodePoint(0xfeff);

const parsed = (text: string): DiffManifest => {
  const result = parseDiffManifest(text);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const entries = (text: string): [string, string][] => [...parsed(text)];

const refusal = (text: string): string => {
  const result = parseDiffManifest(text);
  return result.ok ? "accepted" : result.error;
};

/** The sha256 of each file on disk, or null for a missing one. */
const onDisk = (files: readonly (readonly [string, string | null])[]) =>
  new Map<string, string | null>(files);

describe("parseDiffManifest", () => {
  it("reads both separators of sha256sum, in manifest order", () => {
    const text = `${B}  tests/b.c\n${A} *tests/a.bin\n${C}  c.c\n`;
    expect(entries(text)).toEqual([
      ["tests/b.c", B],
      ["tests/a.bin", A],
      ["c.c", C],
    ]);
  });

  it("drops a leading ./, a . step and a doubled slash", () => {
    expect(entries(`${A}  ./tests/a.c\n${B}  tests//./b.c\n`)).toEqual([
      ["tests/a.c", A],
      ["tests/b.c", B],
    ]);
  });

  it("skips blank lines and comments, and takes CRLF line ends", () => {
    const text = `# made by sha256sum\r\n\r\n${A}  a.c\r\n   \n#${B}  b.c\n`;
    expect(entries(text)).toEqual([["a.c", A]]);
  });

  it("drops a byte order mark in front of the text, and only there", () => {
    expect(entries(`${MARK}${A}  a.c\r\n${B}  b.c\r\n`)).toEqual([
      ["a.c", A],
      ["b.c", B],
    ]);
    expect(entries(`${MARK}# a note\n${A}  a.c\n`)).toEqual([["a.c", A]]);
    const inside = `${A}  a.c\n${MARK}${B}  b.c\n`;
    expect(refusal(inside)).toBe(`line 2 ${BAD_LINE}`);
    expect(refusal(MARK)).toBe("the manifest lists no file");
  });

  it("names a bad line by its number", () => {
    const text = `# the suite\n${A}  a.c\n\nnot a sum\n${B}  b.c\n`;
    expect(refusal(text)).toBe(`line 4 ${BAD_LINE}`);
  });

  it("refuses a line that is not 64 lower-case hex characters, two spaces and a path", () => {
    const bad = [
      `${A} a.c`,
      `${A}\ta.c`,
      `${A}  `,
      `${A.slice(1)}  a.c`,
      `${A}a  a.c`,
      `${A.toUpperCase()}  a.c`,
      ` ${A}  a.c`,
      `\\${A}  a\\\\b.c`,
      `SHA256 (a.c) = ${A}`,
      `${A}  ./`,
    ];
    for (const line of bad) {
      const text = `${B}  ok.c\n${line}\n`;
      expect(refusal(text), line).toBe(`line 2 ${BAD_LINE}`);
    }
  });

  it("refuses the same path with another sum", () => {
    expect(refusal(`${A}  a.c\n${B}  b.c\n${B}  ./a.c\n`)).toBe(
      "line 3 lists a.c again with another sum",
    );
  });

  it("takes the same path with the same sum twice", () => {
    expect(entries(`${A}  a.c\n${B}  b.c\n${A}  ./a.c\n`)).toEqual([
      ["a.c", A],
      ["b.c", B],
    ]);
  });

  it("refuses an absolute path and a path with a .. step", () => {
    const outside = "names a path outside the manifest's folder";
    expect(refusal(`${A}  a.c\n${B}  /a.c\n`)).toBe(`line 2 ${outside}`);
    for (const path of ["../a.c", "tests/../../a.c", "tests/..", ".."])
      expect(refusal(`${A}  ${path}\n`), path).toBe(`line 1 ${outside}`);
  });

  it("takes a name that only starts with two dots", () => {
    expect(entries(`${A}  ..notes/a.c\n${B}  b...c\n`)).toEqual([
      ["..notes/a.c", A],
      ["b...c", B],
    ]);
  });

  it("refuses a manifest that lists no file", () => {
    for (const text of ["", "\n\n", "# nothing yet\n"])
      expect(refusal(text)).toBe("the manifest lists no file");
  });

  it("takes 50000 files and refuses one more", () => {
    const lines = Array.from(
      { length: MANIFEST_MAX_ENTRIES + 1 },
      (_, index) => `${A}  case${index}.c`,
    );
    const full = lines.slice(0, MANIFEST_MAX_ENTRIES);
    expect(parsed(full.join("\n")).size).toBe(50_000);
    expect(parsed([...full, ...full].join("\n")).size).toBe(50_000);
    expect(refusal(lines.join("\n"))).toBe(
      "the manifest lists more than 50000 files",
    );
  });
});

describe("manifestProblems", () => {
  const manifest = parsed(`${A}  a.c\n${B}  b.c\n${C}  c.c\n${A}  d.c\n`);
  const clean = onDisk([
    ["a.c", A],
    ["b.c", B],
    ["c.c", C],
    ["d.c", A],
  ]);

  it("finds nothing when every listed file matches and every used file is listed", () => {
    expect(manifestProblems(manifest, clean, ["c.c", "a.c"])).toEqual([]);
    expect(manifestProblems(manifest, clean, [])).toEqual([]);
  });

  it("reports an edited file, a removed file and a file that is not listed", () => {
    const actual = onDisk([
      ["a.c", B],
      ["b.c", null],
      ["c.c", C],
      ["d.c", A],
    ]);
    expect(manifestProblems(manifest, actual, ["c.c", "new.c"])).toEqual([
      "a.c does not match its sha256",
      "b.c is listed but missing",
      "new.c is not listed",
    ]);
  });

  it("reports a removed file that the run does not use", () => {
    const actual = onDisk([
      ["a.c", A],
      ["b.c", B],
      ["c.c", C],
      ["d.c", null],
    ]);
    expect(manifestProblems(manifest, actual, ["a.c"])).toEqual([
      "d.c is listed but missing",
    ]);
  });

  it("counts a listed path with no sum given as missing", () => {
    const actual = onDisk([
      ["a.c", A],
      ["b.c", B],
    ]);
    expect(manifestProblems(manifest, actual, [])).toEqual([
      "c.c is listed but missing",
      "d.c is listed but missing",
    ]);
  });

  it("puts listed files first in manifest order, then used files in the order given", () => {
    const unsorted = parsed(`${A}  z.c\n${B}  m.c\n${C}  a.c\n`);
    const actual = onDisk([
      ["a.c", A],
      ["m.c", B],
      ["z.c", null],
    ]);
    const used = ["y.c", "m.c", "b.c"];
    expect(manifestProblems(unsorted, actual, used)).toEqual([
      "z.c is listed but missing",
      "a.c does not match its sha256",
      "y.c is not listed",
      "b.c is not listed",
    ]);
  });

  it("reports a used file once", () => {
    const used = ["n.c", "a.c", "n.c"];
    expect(manifestProblems(manifest, clean, used)).toEqual([
      "n.c is not listed",
    ]);
  });
});
