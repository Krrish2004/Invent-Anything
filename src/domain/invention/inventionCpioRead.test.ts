import { describe, expect, it } from "vitest";

import { cpioArchive, type CpioEntry } from "./inventionCpio.js";
import { readCpio } from "./inventionCpioRead.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const file = (name: string, text: string): CpioEntry => ({
  name,
  data: encoder.encode(text),
});

const built = (entries: readonly CpioEntry[]): Uint8Array => {
  const result = cpioArchive(entries);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** The archive of one file `ab` that holds `xyz`: its record takes 120 bytes, the trailer starts there. */
const small = (): Uint8Array => built([file("ab", "xyz")]);

/** The records of an archive as `name mode-in-octal data`. */
const listed = (archive: Uint8Array): string[] => {
  const result = readCpio(archive);
  if (!result.ok) throw new Error(result.error);
  return result.value.map(
    ({ name, mode, data }) =>
      `${name} ${mode.toString(8)} ${decoder.decode(data)}`,
  );
};

const refusal = (archive: Uint8Array): string => {
  const result = readCpio(archive);
  return result.ok ? "accepted" : result.error;
};

/** A copy of an archive with the ASCII text written over it at `at`. */
const patch = (archive: Uint8Array, at: number, text: string): Uint8Array => {
  const copy = archive.slice();
  copy.set(encoder.encode(text), at);
  return copy;
};

describe("readCpio", () => {
  it("reads files and folders in archive order, with mode and data", () => {
    const archive = built([
      { name: "bin/init", data: encoder.encode("run"), executable: true },
      file("etc/motd", "hello\n"),
    ]);
    expect(listed(archive)).toEqual([
      "bin 40755 ",
      "bin/init 100755 run",
      "etc 40755 ",
      "etc/motd 100644 hello\n",
    ]);
  });

  it("gives the data as a view of the archive", () => {
    const archive = small();
    const records = readCpio(archive);
    if (!records.ok) throw new Error(records.error);
    const data = records.value[0]?.data;
    expect(data?.byteOffset).toBe(archive.byteOffset + 116);
    expect(data?.buffer).toBe(archive.buffer);
  });

  it("stops at the trailer and reads nothing after it", () => {
    const one = small();
    const two = new Uint8Array(1024);
    two.set(one);
    two.set(built([file("later", "no")]), 512);
    expect(listed(two)).toEqual(["ab 100644 xyz"]);
    const garbage = new Uint8Array(600).fill(0x21);
    garbage.set(one.subarray(0, 244));
    expect(listed(garbage)).toEqual(["ab 100644 xyz"]);
  });

  it("takes lower-case hex digits and an archive that is not padded to 512", () => {
    const lower = patch(small(), 14, "000081a4");
    expect(listed(lower.subarray(0, 244))).toEqual(["ab 100644 xyz"]);
  });

  it("reads an archive with no entry as an empty list", () => {
    expect(listed(built([]))).toEqual([]);
  });
});

describe("readCpio refusals", () => {
  it("refuses a record without the magic 070701", () => {
    expect(refusal(patch(small(), 0, "070702"))).toBe(
      "the record at byte 0 does not start with the magic 070701",
    );
    expect(refusal(patch(small(), 120, "\u007fELF"))).toBe(
      "the record at byte 120 does not start with the magic 070701",
    );
    expect(refusal(encoder.encode("not an archive"))).toBe(
      "the record at byte 0 does not start with the magic 070701",
    );
  });

  it("refuses a record that runs past the end, in its header, its name or its data", () => {
    const past = "the record at byte 0 runs past the end of the archive";
    expect(refusal(small().subarray(0, 60))).toBe(past);
    expect(refusal(small().subarray(0, 111))).toBe(past);
    expect(refusal(small().subarray(0, 118))).toBe(past);
    // A size field that asks for more than the archive holds: of the data, then of the name.
    expect(refusal(patch(small(), 54, "7FFFFFFF"))).toBe(past);
    expect(refusal(patch(small(), 94, "7FFFFFFF"))).toBe(past);
  });

  it("refuses an archive that ends with no trailer", () => {
    const none = "the archive ends with no TRAILER!!! record";
    expect(refusal(small().subarray(0, 120))).toBe(none);
    expect(refusal(small().subarray(0, 119))).toBe(none);
    expect(refusal(new Uint8Array(0))).toBe(none);
  });

  it("refuses a header field that is not 8 hex digits, and a record with no name", () => {
    expect(refusal(patch(small(), 6, "0000000G"))).toBe(
      "the record at byte 0 has a header field that is not 8 hex digits",
    );
    expect(refusal(patch(small(), 94, "00000000"))).toBe(
      "the record at byte 0 has no name",
    );
  });
});
