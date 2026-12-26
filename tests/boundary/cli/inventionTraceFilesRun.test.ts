import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  eachLine,
  ends,
  failureText,
  normalizeRegions,
  parseMaskOption,
} from "../../../src/cli/inventionTraceFilesRun.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const PCIDEV =
  "PCIDEV 0000:00 10ee3000 0 fec00000 0 0 0 0 0 0 100000 0 0 0 0 0 0 vgem";

describe("parseMaskOption", () => {
  it("reads a register and a hex mask", () => {
    const parsed = parseMaskOption("bar0+0x70008=0xff");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.name).toBe("bar0+0x70008");
      expect(parsed.value.mask).toBe(0xffn);
    }
  });

  it("takes upper-case digits and leading zeros", () => {
    const parsed = parseMaskOption("bar0+0x0=0x00FF");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.mask).toBe(0xffn);
  });

  it("refuses a value without an equals sign", () => {
    const parsed = parseMaskOption("bar0+0x70008");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("is not a mask such as");
  });

  it("refuses a register that is not a register", () => {
    const parsed = parseMaskOption("bad=0xff");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("is not a register");
  });

  it("refuses a mask that is not 0x hex", () => {
    const parsed = parseMaskOption("bar0+0x0=ff");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("is not 0x<hex digits>");
  });
});

describe("normalizeRegions", () => {
  it("needs no regions for vfio", async () => {
    const parsed = await normalizeRegions("in.log", "vfio", undefined, []);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toEqual([]);
  });

  it("reads the region values", async () => {
    const parsed = await normalizeRegions("in.log", "mmiotrace", undefined, [
      "bar0=0xfec00000:0x100000",
    ]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(parsed.value).toEqual([
        { name: "bar0", base: 0xfec00000n, length: 0x100000n },
      ]);
  });

  it("refuses a region value that is not a region", async () => {
    const parsed = await normalizeRegions("in.log", "mmiotrace", undefined, [
      "bad",
    ]);
    expect(parsed.ok).toBe(false);
  });

  it("refuses mmiotrace with neither a device nor a region", async () => {
    const parsed = await normalizeRegions("in.log", "mmiotrace", undefined, []);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok)
      expect(parsed.error).toBe(
        "give --device <vendor:device> or --region <name>=0x<base>:0x<length>",
      );
  });

  it("reads the device regions from the PCIDEV line", async () => {
    const dir = await createTestTempDirectory("rea-trace-run-");
    const input = join(dir, "log.txt");
    await writeFile(input, `${PCIDEV}\n`);
    const parsed = await normalizeRegions(input, "mmiotrace", "10ee:3000", []);
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(parsed.value).toEqual([
        { name: "bar0", base: 0xfec00000n, length: 0x100000n },
      ]);
  });
});

describe("failureText", () => {
  it("names a file that could not be read", () => {
    expect(failureText(new Error("boom"), "in.log")).toBe(
      "cannot read in.log: boom",
    );
  });

  it("names the output when the failure names it", () => {
    const cause = Object.assign(new Error("nope"), { path: "out.trace" });
    expect(failureText(cause, "in.log", "out.trace")).toBe(
      "cannot write out.trace: nope",
    );
  });
});

describe("eachLine", () => {
  it("gives each line with its 1-based number", async () => {
    const dir = await createTestTempDirectory("rea-trace-run-");
    const input = join(dir, "lines.txt");
    await writeFile(input, "a\nb\nc\n");
    const seen: Array<[string, number]> = [];
    await eachLine(input, (line, number) => {
      seen.push([line, number]);
      return true;
    });
    expect(seen).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
    ]);
  });

  it("stops when the handler returns false", async () => {
    const dir = await createTestTempDirectory("rea-trace-run-");
    const input = join(dir, "lines.txt");
    await writeFile(input, "a\nb\nc\n");
    const seen: string[] = [];
    await eachLine(input, (line) => {
      seen.push(line);
      return false;
    });
    expect(seen).toEqual(["a"]);
  });

  it("throws when the input cannot be read", async () => {
    const dir = await createTestTempDirectory("rea-trace-run-");
    await expect(
      eachLine(join(dir, "missing.txt"), () => true),
    ).rejects.toThrow();
  });
});

describe("ends", () => {
  it("puts a line end after every line", () => {
    expect(ends(["a", "b"])).toBe("a\nb\n");
    expect(ends([])).toBe("");
  });
});
