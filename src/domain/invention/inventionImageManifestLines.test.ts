import { describe, expect, it } from "vitest";

import {
  readImageLine,
  type ImageDraft,
} from "./inventionImageManifestLines.js";

const emptyDraft = (): ImageDraft => ({
  programs: [],
  files: [],
  guests: new Map(),
  folders: new Map(),
});

/** Read the lines into one draft, numbered from 1; the result of each line. */
const read = (...lines: string[]) => {
  const draft = emptyDraft();
  const results = lines.map((text, index) =>
    readImageLine(text, index + 1, draft),
  );
  return { draft, results };
};

/** The reason the last of the lines is refused; the lines before it must be accepted. */
const refusal = (...lines: string[]): string => {
  const { results } = read(...lines);
  expect(results.slice(0, -1)).toEqual(lines.slice(1).map(() => null));
  return results.at(-1) ?? "accepted";
};

const guest = (word: string): string => `the guest path "${word}"`;

describe("readImageLine", () => {
  it("reads a program line: a guest path stored without its slash, and the sources", () => {
    const { draft, results } = read(
      "program /bin/init user/crt0.S user/init.c",
      "program\t/sbin/sh   user/sh.s",
    );
    expect(results).toEqual([null, null]);
    expect(draft.programs).toEqual([
      { guest: "bin/init", sources: ["user/crt0.S", "user/init.c"], line: 1 },
      { guest: "sbin/sh", sources: ["user/sh.s"], line: 2 },
    ]);
    expect(draft.files).toEqual([]);
  });

  it("reads a file line", () => {
    const { draft, results } = read("file /etc/motd data/motd.txt");
    expect(results).toEqual([null]);
    expect(draft.files).toEqual([
      { guest: "etc/motd", path: "data/motd.txt", line: 1 },
    ]);
  });

  it("reads a cflags line and an ldscript line, each with its line", () => {
    const { draft, results } = read(
      "cflags -m64 -ffreestanding -nostdlib -static",
      "ldscript user/user64.ld",
    );
    expect(results).toEqual([null, null]);
    expect(draft.cflags).toEqual({
      value: ["-m64", "-ffreestanding", "-nostdlib", "-static"],
      line: 1,
    });
    expect(draft.ldscript).toEqual({ value: "user/user64.ld", line: 2 });
  });

  it("refuses an unknown keyword and a NUL byte", () => {
    expect(refusal("copy /a b")).toBe(
      'unknown line kind "copy": write one of program, file, cflags, ldscript',
    );
    expect(refusal("PROGRAM /a a.c")).toContain('unknown line kind "PROGRAM"');
    expect(refusal("file /a a\u0000b")).toBe("the line holds a NUL byte");
  });

  it("refuses a line with the wrong number of words, with its usage", () => {
    const program = 'expected "program <guest path> <source> [<source> ...]"';
    expect(refusal("program")).toBe(program);
    expect(refusal("program /bin/init")).toBe(program);
    const file = 'expected "file <guest path> <workspace path>"';
    expect(refusal("file")).toBe(file);
    expect(refusal("file /a")).toBe(file);
    expect(refusal("file /a b c")).toBe(file);
    expect(refusal("cflags")).toBe('expected "cflags <word> [<word> ...]"');
    expect(refusal("ldscript")).toBe('expected "ldscript <path>"');
    expect(refusal("ldscript a.ld b.ld")).toBe('expected "ldscript <path>"');
  });

  it("refuses a second cflags or ldscript line, with the first line", () => {
    expect(refusal("cflags -m32", "program /a a.c", "cflags -m64")).toBe(
      "cflags is given twice (first on line 1)",
    );
    expect(refusal("ldscript a.ld", "ldscript b.ld")).toBe(
      "ldscript is given twice (first on line 1)",
    );
    const words = Array.from({ length: 257 }, (_, i) => `-D${i}`);
    expect(refusal(`cflags ${words.join(" ")}`)).toBe(
      "a cflags line takes at most 256 words",
    );
  });
});

describe("readImageLine paths", () => {
  it("refuses a guest path that does not start with one slash or is no archive name", () => {
    for (const word of ["etc/motd", "//etc/motd", "motd"])
      expect(refusal(`file ${word} motd`)).toBe(
        `${guest(word)} must start with one slash`,
      );
    expect(refusal("file / motd")).toBe(`${guest("/")} names no file`);
    expect(refusal("file /a//b motd")).toBe(
      `${guest("/a//b")} has an empty segment`,
    );
    expect(refusal("file /etc/ motd")).toBe(
      `${guest("/etc/")} has an empty segment`,
    );
    expect(refusal("program /a/../b b.c")).toBe(
      `${guest("/a/../b")} has a . or .. segment`,
    );
    expect(refusal(`file /${"n".repeat(256)} motd`)).toContain(
      "is 256 bytes long, and a name holds at most 255",
    );
  });

  it("refuses a guest path given twice, with the first line", () => {
    expect(refusal("file /a x", "program /a a.c")).toBe(
      `${guest("/a")} is given twice (first on line 1)`,
    );
    expect(refusal("program /a a.c", "file /b x", "file /b y")).toBe(
      `${guest("/b")} is given twice (first on line 2)`,
    );
  });

  it("refuses a guest path that is a file and a folder at once", () => {
    expect(refusal("file /bin x", "program /bin/sh sh.c")).toBe(
      `${guest("/bin/sh")} lies inside /bin, which line 1 gives as a file`,
    );
    expect(refusal("file /a x", "file /a/b/c y")).toBe(
      `${guest("/a/b/c")} lies inside /a, which line 1 gives as a file`,
    );
    expect(refusal("program /bin/sh sh.c", "file /bin x")).toBe(
      `${guest("/bin")} is a folder of the guest path on line 1`,
    );
    expect(refusal("file /a/b/c x", "file /a/d y", "file /a/b z")).toBe(
      `${guest("/a/b")} is a folder of the guest path on line 1`,
    );
  });

  it("refuses a workspace path that is absolute or has a .. segment", () => {
    expect(refusal("file /a /etc/passwd")).toBe(
      'the workspace path "/etc/passwd" must be relative to the workspace',
    );
    expect(refusal("file /a data/../../x")).toBe(
      'the workspace path "data/../../x" has a .. segment',
    );
    expect(refusal("program /a ../x.c")).toBe(
      'the source "../x.c" has a .. segment',
    );
    expect(refusal("program /a /usr/x.c")).toBe(
      'the source "/usr/x.c" must be relative to the workspace',
    );
    expect(read("file /a data/..x", "file /b ...")).toMatchObject({
      results: [null, null],
    });
  });

  it("refuses a source that is no C or assembly file, or that the compiler would read as an option", () => {
    for (const source of ["a.o", "a.cpp", "a.C", "a", "a.c.txt"])
      expect(refusal(`program /a ok.c ${source}`)).toBe(
        `the source "${source}" must end in .c, .S or .s`,
      );
    for (const source of ["-x.c", "--help.c", "@args.c"])
      expect(refusal(`program /a ${source}`)).toBe(
        `the source "${source}" starts with - or @, which the compiler would read as an option`,
      );
    const sources = Array.from({ length: 257 }, (_, i) => `s${i}.c`);
    expect(refusal(`program /a ${sources.join(" ")}`)).toBe(
      "a program takes at most 256 sources",
    );
  });

  it("refuses a linker script that is absolute, leaves the workspace or holds a comma", () => {
    expect(refusal("ldscript /usr/lib/x.ld")).toBe(
      'the linker script "/usr/lib/x.ld" must be relative to the workspace',
    );
    expect(refusal("ldscript ../x.ld")).toBe(
      'the linker script "../x.ld" has a .. segment',
    );
    expect(refusal("ldscript a.ld,--wrap=main")).toBe(
      'the linker script "a.ld,--wrap=main" holds a comma, which would split the linker option',
    );
  });
});
