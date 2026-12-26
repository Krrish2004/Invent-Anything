import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  normalizeTraceFile,
  sliceTraceFile,
  summarizeTraceFile,
} from "../../../src/cli/inventionTraceFiles.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const DEVICE = "10ee:3000";
const REGION = "bar0=0xfec00000:0x100000";
// PCIDEV, bus:devfn, vendordevice, irq, seven resource starts, seven lengths, driver: 19 fields.
const PCIDEV =
  "PCIDEV 0000:00 10ee3000 0 fec00000 0 0 0 0 0 0 100000 0 0 0 0 0 0 vgem";

/** An mmiotrace log: VERSION, a PCIDEV line for DEVICE, a MAP line, marks and accesses inside and outside bar0. */
const MMIO_LOG = [
  "VERSION 20070824",
  PCIDEV,
  "MAP 0 0 fec00000 10000",
  "MARK 1.000000 modeset start",
  "W 4 2.000000 0 0xfec70008 0x80000000 0x1000 100",
  "R 4 3.000000 0 0xfec70008 0xc0000000 0x1000 100",
  "W 4 4.000000 0 0x1000 0x42 0x1000 100",
  "R 4 5.000000 0 0x2000 0x43 0x1000 100",
  "MARK 6.000000 modeset end",
].join("\n");

const NORMALIZED = [
  "MARK modeset start",
  "W32 bar0+0x70008 0x80000000",
  "R32 bar0+0x70008 -> 0xc0000000",
  "MARK modeset end",
].join("\n");

const NORMALIZED_COUNT =
  "normalized 2 accesses and 2 marks into %OUTPUT%; left out: 2 accesses outside the regions, 3 other lines";

/** A trace file for the slice cases: a window between two marks, a dropped register, a masked write and three equal reads. */
const SLICE_TRACE = [
  "MARK begin",
  "W32 bar0+0x0 0xaa",
  "R32 bar0+0x4 -> 0x1",
  "R32 bar0+0x4 -> 0x1",
  "R32 bar0+0x4 -> 0x1",
  "W32 bar0+0x8 0xbb",
  "W32 bar0+0x100 0xcc",
  "MARK end",
].join("\n");

const SLICE_LINES = [
  "W32 bar0+0x0 0xaa",
  "R32 bar0+0x4 -> 0x1 # x3",
  "W32 bar0+0x8 0xbb & 0xf0",
];

const SLICE_BYTES = SLICE_LINES.reduce(
  (sum, line) => sum + Buffer.byteLength(line) + 1,
  0,
);

const write = async (
  dir: string,
  name: string,
  text: string,
): Promise<string> => {
  const path = join(dir, name);
  await writeFile(path, text);
  return path;
};

/** An mmiotrace log with `count` accesses inside bar0 and the two header lines, for batching. */
const mmioAccessLog = (count: number): string =>
  [
    "VERSION 20070824",
    PCIDEV,
    ...Array.from(
      { length: count },
      (_, index) => `W 4 ${index + 1}.000000 0 0xfec70008 0x1 0x1000 100`,
    ),
  ].join("\n");

describe("normalizeTraceFile", () => {
  it("normalizes an mmiotrace log with the device option", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(dir, "log.txt", MMIO_LOG);
    const output = join(dir, "out.trace");
    const result = await normalizeTraceFile({
      input,
      output,
      format: "mmiotrace",
      device: DEVICE,
      regions: [],
    });
    expect(result.ok).toBe(true);
    expect(result.text).toBe(NORMALIZED_COUNT.replace("%OUTPUT%", output));
    expect(await readFile(output, "utf8")).toBe(`${NORMALIZED}\n`);
  });

  it("normalizes the same log with a region option", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(dir, "log.txt", MMIO_LOG);
    const output = join(dir, "out.trace");
    const result = await normalizeTraceFile({
      input,
      output,
      format: "mmiotrace",
      regions: [REGION],
    });
    expect(result.ok).toBe(true);
    expect(result.text).toBe(NORMALIZED_COUNT.replace("%OUTPUT%", output));
    expect(await readFile(output, "utf8")).toBe(`${NORMALIZED}\n`);
  });

  it("normalizes vfio lines", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(
      dir,
      "vfio.log",
      [
        "vfio_region_write  (0000:01:00.0:region0+0x70008, 0x80000000, 4)",
        "vfio_region_read  (0000:01:00.0:region0+0x70008, 4) = 0xc0000000",
        "qemu-system-x86_64 starting",
      ].join("\n"),
    );
    const output = join(dir, "out.trace");
    const result = await normalizeTraceFile({
      input,
      output,
      format: "vfio",
      regions: [],
    });
    expect(result.ok).toBe(true);
    expect(await readFile(output, "utf8")).toBe(
      "W32 bar0+0x70008 0x80000000\nR32 bar0+0x70008 -> 0xc0000000\n",
    );
    expect(result.text).toBe(
      `normalized 2 accesses and 0 marks into ${output}; left out: 0 accesses outside the regions, 1 other lines`,
    );
  });

  it("refuses mmiotrace with neither a device nor a region", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(dir, "log.txt", MMIO_LOG);
    const output = join(dir, "out.trace");
    const result = await normalizeTraceFile({
      input,
      output,
      format: "mmiotrace",
      regions: [],
    });
    expect(result.ok).toBe(false);
    expect(result.text).toBe(
      "give --device <vendor:device> or --region <name>=0x<base>:0x<length>",
    );
    expect(existsSync(output)).toBe(false);
  });

  it("removes the output when no access was recognised", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(
      dir,
      "log.txt",
      ["VERSION 20070824", PCIDEV, "MARK 1.000000 nothing here"].join("\n"),
    );
    const output = join(dir, "out.trace");
    const result = await normalizeTraceFile({
      input,
      output,
      format: "mmiotrace",
      device: DEVICE,
      regions: [],
    });
    expect(result.ok).toBe(false);
    expect(result.text).toBe(
      `no access was recognised in ${input}: check --format, --device and --region`,
    );
    expect(existsSync(output)).toBe(false);
  });

  it("reports an input file that does not exist", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const result = await normalizeTraceFile({
      input: join(dir, "missing.log"),
      output: join(dir, "out.trace"),
      format: "mmiotrace",
      device: DEVICE,
      regions: [],
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("cannot read");
    expect(result.text).toContain("missing.log");
  });

  it("refuses to write the normalized trace over its own input", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(dir, "log.txt", MMIO_LOG);
    const result = await normalizeTraceFile({
      input,
      output: input,
      format: "mmiotrace",
      device: DEVICE,
      regions: [],
    });
    expect(result.ok).toBe(false);
    expect(result.text).toBe(
      "normalize will not write over the input: give --output a different file",
    );
    expect(await readFile(input, "utf8")).toBe(MMIO_LOG);
  });

  it("writes the entry lines in more than one batch", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const accesses = 4097;
    const input = await write(dir, "log.txt", mmioAccessLog(accesses));
    const output = join(dir, "out.trace");
    const result = await normalizeTraceFile({
      input,
      output,
      format: "mmiotrace",
      device: DEVICE,
      regions: [],
    });
    expect(result.ok).toBe(true);
    expect(result.text).toBe(
      `normalized ${accesses} accesses and 0 marks into ${output}; left out: 0 accesses outside the regions, 2 other lines`,
    );
    const written = await readFile(output, "utf8");
    expect(written.split("\n").filter((line) => line !== "")).toHaveLength(
      accesses,
    );
  });
});

describe("sliceTraceFile", () => {
  it("cuts a window with a drop, a mask and folded reads", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(dir, "trace.txt", SLICE_TRACE);
    const output = join(dir, "slice.trace");
    const result = await sliceTraceFile({
      input,
      output,
      from: "begin",
      to: "end",
      drop: ["bar0+0x100"],
      masks: ["bar0+0x8=0xf0"],
      keepRepeats: false,
    });
    expect(result.ok).toBe(true);
    expect(await readFile(output, "utf8")).toBe(
      SLICE_LINES.map((line) => `${line}\n`).join(""),
    );
    expect(result.text).toBe(
      `kept 3 of 6 accesses (1 dropped, 2 repeated reads folded) into ${output}, ${SLICE_BYTES} bytes`,
    );
  });

  it("writes the read the cutter held back at the end of the trace", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(
      dir,
      "trace.txt",
      ["W32 bar0+0x0 0xaa", "R32 bar0+0x4 -> 0x1"].join("\n"),
    );
    const output = join(dir, "slice.trace");
    const result = await sliceTraceFile({
      input,
      output,
      drop: [],
      masks: [],
      keepRepeats: false,
    });
    expect(result.ok).toBe(true);
    expect(await readFile(output, "utf8")).toBe(
      "W32 bar0+0x0 0xaa\nR32 bar0+0x4 -> 0x1\n",
    );
    const bytes =
      Buffer.byteLength("W32 bar0+0x0 0xaa") +
      1 +
      Buffer.byteLength("R32 bar0+0x4 -> 0x1") +
      1;
    expect(result.text).toBe(
      `kept 2 of 2 accesses (0 dropped, 0 repeated reads folded) into ${output}, ${bytes} bytes`,
    );
  });

  it("writes nothing when a marker is missing", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(dir, "trace.txt", SLICE_TRACE);
    const output = join(dir, "slice.trace");
    const result = await sliceTraceFile({
      input,
      output,
      from: "nowhere",
      drop: [],
      masks: [],
      keepRepeats: false,
    });
    expect(result.ok).toBe(false);
    expect(result.text).toBe("the marker nowhere was not found");
    expect(existsSync(output)).toBe(false);
  });

  it("refuses a broken input line with its line number", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(
      dir,
      "trace.txt",
      ["MARK begin", "W32 bar0+0x0 0xaa", "not a trace line"].join("\n"),
    );
    const output = join(dir, "slice.trace");
    const result = await sliceTraceFile({
      input,
      output,
      drop: [],
      masks: [],
      keepRepeats: false,
    });
    expect(result.ok).toBe(false);
    expect(result.text.startsWith(`${input}:3:`)).toBe(true);
    expect(result.text).toContain("unknown first word");
    expect(existsSync(output)).toBe(false);
  });

  it("stops when the slice passes the byte limit", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(dir, "trace.txt", SLICE_TRACE);
    const output = join(dir, "slice.trace");
    const result = await sliceTraceFile(
      { input, output, drop: [], masks: [], keepRepeats: false },
      10,
    );
    expect(result.ok).toBe(false);
    expect(result.text).toBe(
      "the slice passes 10 bytes, the most a reference file may have: cut a smaller window",
    );
    expect(existsSync(output)).toBe(false);
  });

  it("reports an input file that does not exist", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const output = join(dir, "slice.trace");
    const result = await sliceTraceFile({
      input: join(dir, "missing.trace"),
      output,
      drop: [],
      masks: [],
      keepRepeats: false,
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("cannot read");
    expect(existsSync(output)).toBe(false);
  });

  it("uses the default byte limit when no limit is given", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(
      dir,
      "trace.txt",
      ["W32 bar0+0x0 0xaa", "R32 bar0+0x4 -> 0x1"].join("\n"),
    );
    const output = join(dir, "slice.trace");
    const result = await sliceTraceFile({
      input,
      output,
      drop: [],
      masks: [],
      keepRepeats: false,
    });
    expect(result.ok).toBe(true);
    expect(await readFile(output, "utf8")).toBe(
      "W32 bar0+0x0 0xaa\nR32 bar0+0x4 -> 0x1\n",
    );
  });
});

describe("summarizeTraceFile", () => {
  it("summarizes a small trace line for line", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(
      dir,
      "trace.txt",
      ["W32 bar0+0x0 0x1", "W32 bar0+0x0 0x2", "R32 bar0+0x4 -> 0xff"].join(
        "\n",
      ),
    );
    const result = await summarizeTraceFile(input);
    expect(result.ok).toBe(true);
    expect(result.text).toBe(
      [
        "3 accesses (2 writes, 1 reads) of 2 registers, 0 marks",
        "registers written, in the order of their first write:",
        "  bar0+0x0 W32: 2 writes (first 0x1 at access 1, last 0x2)",
        "registers only read, in the order of their first read:",
        "  bar0+0x4 R32: 1 reads, 1 values (0xff x1)",
      ].join("\n"),
    );
  });

  it("refuses a broken input line with its line number", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const input = await write(
      dir,
      "trace.txt",
      ["W32 bar0+0x0 0x1", "broken"].join("\n"),
    );
    const result = await summarizeTraceFile(input);
    expect(result.ok).toBe(false);
    expect(result.text.startsWith(`${input}:2:`)).toBe(true);
  });

  it("reports an input file that does not exist", async () => {
    const dir = await createTestTempDirectory("rea-trace-");
    const result = await summarizeTraceFile(join(dir, "missing.trace"));
    expect(result.ok).toBe(false);
    expect(result.text).toContain("cannot read");
  });
});
