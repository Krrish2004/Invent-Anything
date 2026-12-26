import { describe, expect, it } from "vitest";

import {
  CPIO_MAX_DATA_BYTES,
  CPIO_MAX_ENTRIES,
  cpioAligned,
  cpioArchive,
  cpioFolders,
  cpioNameProblem,
  type CpioEntry,
} from "./inventionCpio.js";
import { readCpio } from "./inventionCpioRead.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The places of header fields, counted from 0 after the magic. */
const INO = 0;
const MODE = 1;
const NLINK = 4;
const NAMESIZE = 11;
const FOLDER = 0o40755;
const FILE = 0o100644;
const PROGRAM = 0o100755;

const file = (name: string, text = ""): CpioEntry => ({
  name,
  data: encoder.encode(text),
});

const program = (name: string, text: string): CpioEntry => ({
  ...file(name, text),
  executable: true,
});

const built = (entries: readonly CpioEntry[]): Uint8Array => {
  const result = cpioArchive(entries);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const refused = (entries: readonly CpioEntry[]): string => {
  const result = cpioArchive(entries);
  return result.ok ? "accepted" : result.error;
};

/** The records of an archive, each with its data as text. */
const listed = (archive: Uint8Array) => {
  const result = readCpio(archive);
  if (!result.ok) throw new Error(result.error);
  return result.value.map(({ name, mode, data }) => ({
    name,
    mode,
    text: decoder.decode(data),
  }));
};

const names = (archive: Uint8Array): string[] =>
  listed(archive).map(({ name }) => name);

/** The bytes from `start` up to `end` as text: headers and the names used here are ASCII. */
const ascii = (archive: Uint8Array, start: number, end: number): string =>
  decoder.decode(archive.subarray(start, end));

/** One 8-digit field of the header that starts at `at`. */
const field = (archive: Uint8Array, at: number, index: number): string =>
  ascii(archive, at + 6 + index * 8, at + 14 + index * 8);

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length &&
  left.every((byte, index) => byte === right[index]);

describe("cpioArchive", () => {
  it("packs two files in two folders, each folder before its first file", () => {
    const archive = built([
      program("bin/init", "\u007fELF"),
      file("etc/motd", "hello\n"),
    ]);
    expect(listed(archive)).toEqual([
      { name: "bin", mode: FOLDER, text: "" },
      { name: "bin/init", mode: PROGRAM, text: "\u007fELF" },
      { name: "etc", mode: FOLDER, text: "" },
      { name: "etc/motd", mode: FILE, text: "hello\n" },
    ]);
  });

  it("writes the header of the first record character for character", () => {
    const archive = built([file("hello.txt", "hi\n")]);
    const header = [
      "070701",
      "00000001", // ino
      "000081A4", // mode 0100644
      "00000000", // uid
      "00000000", // gid
      "00000001", // nlink
      "00000000", // mtime
      "00000003", // filesize
      "00000000", // devmajor
      "00000000", // devminor
      "00000000", // rdevmajor
      "00000000", // rdevminor
      "0000000A", // namesize, the NUL byte counted
      "00000000", // check
    ].join("");
    expect(header).toHaveLength(110);
    expect(ascii(archive, 0, 110)).toBe(header);
    expect(ascii(archive, 110, 119)).toBe("hello.txt");
    expect(archive[119]).toBe(0);
    expect(ascii(archive, 120, 123)).toBe("hi\n");
  });

  it("pads the name and the data to a multiple of 4, counted from the header", () => {
    const archive = built([file("ab", "xyz")]);
    expect(ascii(archive, 110, 112)).toBe("ab");
    expect([...archive.subarray(112, 116)]).toEqual([0, 0, 0, 0]);
    expect(ascii(archive, 116, 119)).toBe("xyz");
    expect(archive[119]).toBe(0);
    expect(ascii(archive, 120, 126)).toBe("070701");
  });

  it("ends with the trailer record and pads the archive to a multiple of 512", () => {
    const archive = built([file("ab", "xyz")]);
    const zeros = "00000000";
    const trailer = `070701${zeros.repeat(4)}00000001${zeros.repeat(6)}0000000B${zeros}`;
    expect(ascii(archive, 120, 230)).toBe(trailer);
    expect(ascii(archive, 230, 240)).toBe("TRAILER!!!");
    expect(archive).toHaveLength(512);
    expect(archive.subarray(240).every((byte) => byte === 0)).toBe(true);
    expect(built([file("big", "x".repeat(600))])).toHaveLength(1024);
    expect(built([])).toHaveLength(512);
    expect(listed(built([]))).toEqual([]);
  });

  it("numbers the records from 1 and gives a folder the mode 040755 and two links", () => {
    const archive = built([file("usr/lib/libc.a", "!<arch>\n")]);
    expect(names(archive)).toEqual(["usr", "usr/lib", "usr/lib/libc.a"]);
    expect(field(archive, 0, INO)).toBe("00000001");
    expect(field(archive, 0, MODE)).toBe("000041ED");
    expect(field(archive, 0, NLINK)).toBe("00000002");
    // The record of usr takes 116 bytes (110 of header, 4 of name, 2 of padding), that of usr/lib 120.
    expect(field(archive, 116, INO)).toBe("00000002");
    expect(field(archive, 236, INO)).toBe("00000003");
    expect(field(archive, 236, MODE)).toBe("000081A4");
    expect(field(archive, 236, NLINK)).toBe("00000001");
  });

  it("gives the same bytes for the same entries in another order", () => {
    const entries = [
      file("etc/motd", "hello\n"),
      program("bin/sh", "sh"),
      file("a.txt", "a"),
      file("Z", "z"),
    ];
    const archive = built(entries);
    expect(sameBytes(archive, built(entries.toReversed()))).toBe(true);
    expect(names(archive)).toEqual([
      "Z",
      "a.txt",
      "bin",
      "bin/sh",
      "etc",
      "etc/motd",
    ]);
  });

  it("orders names by code point, so a folder can come after a file that sorts before its slash", () => {
    const archive = built([file("a/b"), file("a.txt"), file("a/a")]);
    expect(names(archive)).toEqual(["a.txt", "a", "a/a", "a/b"]);
  });

  it("writes a name in UTF-8 and counts its bytes", () => {
    const archive = built([file("grüße.txt", "ok")]);
    expect(names(archive)).toEqual(["grüße.txt"]);
    // Nine characters, eleven bytes, and the NUL byte.
    expect(field(archive, 0, NAMESIZE)).toBe("0000000C");
  });
});

describe("cpioArchive refusals", () => {
  it("refuses a name that is empty, absolute or has an empty, . or .. segment", () => {
    expect(refused([file("")])).toBe('the name "" names no file');
    expect(refused([file("/bin/sh")])).toBe(
      'the name "/bin/sh" starts with a slash',
    );
    for (const name of ["bin//sh", "bin/"])
      expect(refused([file(name)])).toBe(
        `the name "${name}" has an empty segment`,
      );
    for (const name of ["./a", "a/./b", "a/../b", ".."])
      expect(refused([file(name)])).toBe(
        `the name "${name}" has a . or .. segment`,
      );
    expect(refused([file("a\u0000b")])).toContain("holds a NUL byte");
  });

  it("refuses a name over 255 bytes, and names the first bad entry", () => {
    expect(names(built([file("n".repeat(255))]))).toEqual(["n".repeat(255)]);
    expect(refused([file("ok"), file("n".repeat(256))])).toContain(
      "is 256 bytes long, and a name holds at most 255",
    );
    expect(refused([file("é".repeat(128))])).toContain("is 256 bytes long");
    // An error quotes at most 80 characters of a name.
    const cut = `"${"n".repeat(80)}..."`;
    expect(refused([file("n".repeat(256))])).toContain(cut);
  });

  it("refuses a name given twice, and a name that is also a folder of another", () => {
    expect(refused([file("a", "1"), file("a", "2")])).toBe(
      'the name "a" is given twice',
    );
    expect(refused([file("bin/sh"), file("bin")])).toBe(
      'the name "bin" is also a folder of "bin/sh"',
    );
    expect(refused([file("a/b/c"), file("a")])).toBe(
      'the name "a" is also a folder of "a/b/c"',
    );
  });

  it("refuses more than 4096 entries", () => {
    const count = CPIO_MAX_ENTRIES + 1;
    const many = Array.from({ length: count }, (_, i) => file(`f${i}`));
    expect(refused(many)).toBe(
      "4097 entries are more than the 4096 an archive takes",
    );
  });

  it("refuses more than 64 MiB of data", () => {
    // One zeroed half is given twice, so no memory is written.
    const half = new Uint8Array(CPIO_MAX_DATA_BYTES / 2 + 1);
    const entries = [
      { name: "a", data: half },
      { name: "b", data: half },
    ];
    expect(refused(entries)).toBe(
      "the entries hold 67108866 bytes of data, more than the 67108864 an archive takes",
    );
  });
});

describe("cpio names", () => {
  it("says why a name is no entry name, or null", () => {
    expect(cpioNameProblem("bin/init")).toBeNull();
    expect(cpioNameProblem("a.b-c_d/e f")).toBeNull();
    expect(cpioNameProblem("")).toBe("names no file");
    expect(cpioNameProblem("/a")).toBe("starts with a slash");
    expect(cpioNameProblem("a/")).toBe("has an empty segment");
    expect(cpioNameProblem("a/..")).toBe("has a . or .. segment");
  });

  it("lists the folders a name lies in, the outermost first", () => {
    expect(cpioFolders("a/b/c")).toEqual(["a", "a/b"]);
    expect(cpioFolders("a")).toEqual([]);
  });

  it("rounds a byte count up to a multiple of 4", () => {
    expect([0, 1, 4, 113, 116].map(cpioAligned)).toEqual([0, 4, 4, 116, 116]);
  });
});
