import { describe, expect, it } from "vitest";

import {
  mmioTraceLine,
  parseTraceRegion,
  pciDeviceRegions,
  vfioTraceLine,
  type SourceLine,
  type TraceRegion,
} from "./inventionTraceSources.js";

const REGIONS: readonly TraceRegion[] = [
  { name: "bar0", base: 0x10000000n, length: 0x2000n },
];

const value = (line: SourceLine): string =>
  line.kind === "entry" ? line.text : line.kind;

describe("parseTraceRegion", () => {
  it("reads a region with its base and length", () => {
    expect(parseTraceRegion("bar0=0x0:0x1000").ok).toBe(true);
    const parsed = parseTraceRegion("bar5=0xd0000000:0x2000");
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value).toStrictEqual({
      name: "bar5",
      base: 0xd0000000n,
      length: 0x2000n,
    });
  });

  it("takes upper-case digits and leading zeros", () => {
    const parsed = parseTraceRegion("bar0=0x000D0000000:0x002000");
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value.base).toBe(0xd0000000n);
    expect(parsed.value.length).toBe(0x2000n);
  });

  it("refuses a zero length, a bad name and a broken shape", () => {
    for (const text of [
      "bar0=0x0:0x0",
      "Bar0=0x0:0x1000",
      "0bar=0x0:0x1000",
      "bar-0=0x0:0x1000",
      "averylongregionname=0x0:0x1000",
      "bar0=0x0",
      "bar0:0x0:0x1000",
      "bar0=0x:0x1000",
      "",
    ])
      expect(parseTraceRegion(text).ok).toBe(false);
  });
});

describe("pciDeviceRegions", () => {
  const LINE =
    "PCIDEV 0000 10024354 16 00000001d0000004 0000000000005201 " +
    "00000000e0000000 00000000f0000000 00000000f0002006 00000000f0003000 " +
    "00000000000c0000 0000000000002000 0000000000000100 0000000000000000 " +
    "0000000000001000 0000000000001000 0000000000001000 0000000000010000 i915";

  it("reads the regions of the device, leaving out the zero length", () => {
    const regions = pciDeviceRegions(LINE, "1002:4354");
    expect(regions).toStrictEqual([
      { name: "bar0", base: 0x1d0000000n, length: 0x2000n },
      { name: "bar1", base: 0x5200n, length: 0x100n },
      { name: "bar3", base: 0xf0000000n, length: 0x1000n },
      { name: "bar4", base: 0xf0002000n, length: 0x1000n },
      { name: "bar5", base: 0xf0003000n, length: 0x1000n },
      { name: "rom", base: 0xc0000n, length: 0x10000n },
    ]);
  });

  it("clears the four flag bits of a 64-bit start", () => {
    const regions = pciDeviceRegions(LINE, "1002:4354");
    expect(regions?.[0]?.base).toBe(0x1d0000000n);
  });

  it("keeps a start with bit 0 set, a flag bit and not an I/O marker", () => {
    const regions = pciDeviceRegions(LINE, "1002:4354");
    expect(regions?.[1]).toStrictEqual({
      name: "bar1",
      base: 0x5200n,
      length: 0x100n,
    });
  });

  it("reads a device with no driver, whose line holds one field less", () => {
    const regions = pciDeviceRegions(LINE.replace(" i915", ""), "1002:4354");
    expect(regions?.length).toBe(6);
    expect(regions?.[5]).toStrictEqual({
      name: "rom",
      base: 0xc0000n,
      length: 0x10000n,
    });
  });

  it("takes the device in either case and refuses another device", () => {
    expect(pciDeviceRegions(LINE, "1002:4354")).not.toBeNull();
    expect(pciDeviceRegions(LINE, "10:4354")).toBeNull();
    expect(pciDeviceRegions(LINE, "1002:9999")).toBeNull();
    expect(pciDeviceRegions(LINE, "1002")).toBeNull();
  });

  it("returns null for any other line", () => {
    for (const line of [
      "",
      "VERSION 20070824",
      "PCIDEV 0000 10024354 16 short",
      "MAP 0 1",
      LINE.replace("10024354", "1002435"),
    ])
      expect(pciDeviceRegions(line, "1002:4354")).toBeNull();
  });
});

describe("mmioTraceLine", () => {
  it("reads a write and a read inside a region, in the writer's form", () => {
    expect(
      value(mmioTraceLine("W 4 100 0 0x10000004 0x00008000 200 300", REGIONS)),
    ).toBe("W32 bar0+0x4 0x8000");
    expect(
      value(mmioTraceLine("R 4 100 0 0x10001234 0x00000000 200 300", REGIONS)),
    ).toBe("R32 bar0+0x1234 -> 0x0");
  });

  it("maps the width in bytes to the width in bits", () => {
    expect(value(mmioTraceLine("W 1 0 0 0x10000000 0x1 0 0", REGIONS))).toBe(
      "W8 bar0+0x0 0x1",
    );
    expect(value(mmioTraceLine("W 2 0 0 0x10000000 0x1 0 0", REGIONS))).toBe(
      "W16 bar0+0x0 0x1",
    );
    expect(value(mmioTraceLine("W 8 0 0 0x10000000 0x1 0 0", REGIONS))).toBe(
      "W64 bar0+0x0 0x1",
    );
  });

  it("gives outside for an address in no region", () => {
    expect(
      value(mmioTraceLine("W 4 100 0 0x20000000 0x1 200 300", REGIONS)),
    ).toBe("outside");
    expect(value(mmioTraceLine("W 4 100 0 0x10000000 0x1 200 300", []))).toBe(
      "outside",
    );
  });

  it("gives the entry MARK <text> for a marker", () => {
    expect(value(mmioTraceLine("MARK 100 modeset start", REGIONS))).toBe(
      "MARK modeset start",
    );
  });

  it("gives other for every other line", () => {
    for (const line of [
      "",
      "VERSION 20070824",
      "LSPCI 8086 1234",
      "MAP 0 1",
      "UNMAP 0",
      "UNKNOWN foo",
      "R 4 100 0 0x10000004 0x0 200",
      "W 3 100 0 0x10000004 0x0 200 300",
      "W 1 100 0 0x10000004 0x100 200 300",
      "W 4 100 0 0x10000004 0x1FFFFFFFF 200 300",
      "MARK 100",
      "MARK",
      "MARKx 100",
    ])
      expect(value(mmioTraceLine(line, REGIONS))).toBe("other");
  });
});

describe("vfioTraceLine", () => {
  it("reads a write in the real QEMU form, with and without a prefix", () => {
    const write =
      "vfio_region_write  (0000:01:00.0:region0+0x70008, 0x80000000, 4)";
    expect(value(vfioTraceLine(write))).toBe("W32 bar0+0x70008 0x80000000");
    expect(value(vfioTraceLine(`1234.5678 ${write}`))).toBe(
      "W32 bar0+0x70008 0x80000000",
    );
  });

  it("reads a read in the real QEMU form, with and without a prefix", () => {
    const read =
      "vfio_region_read  (0000:01:00.0:region0+0x70008, 4) = 0xc0000000";
    expect(value(vfioTraceLine(read))).toBe("R32 bar0+0x70008 -> 0xc0000000");
    expect(value(vfioTraceLine(`9876.1234 ${read}`))).toBe(
      "R32 bar0+0x70008 -> 0xc0000000",
    );
  });

  it("absorbs any spacing between the event name and the parenthesis", () => {
    expect(
      value(vfioTraceLine("vfio_region_write (d:region0+0x0, 0x1, 4)")),
    ).toBe("W32 bar0+0x0 0x1");
    expect(
      value(vfioTraceLine("vfio_region_read  (d:region0+0x0, 4) = 0x1")),
    ).toBe("R32 bar0+0x0 -> 0x1");
  });

  it("names the regions by index and an unknown index as region<index>", () => {
    expect(
      value(vfioTraceLine("vfio_region_write (d:region6+0x0, 0x1, 1)")),
    ).toBe("W8 rom+0x0 0x1");
    expect(
      value(vfioTraceLine("vfio_region_read (d:region7+0x4, 4) = 0x1")),
    ).toBe("R32 cfg+0x4 -> 0x1");
    expect(
      value(vfioTraceLine("vfio_region_write (d:region8+0x0, 0x1, 4)")),
    ).toBe("W32 vga+0x0 0x1");
    expect(
      value(vfioTraceLine("vfio_region_write (d:region9+0x10, 0x1, 2)")),
    ).toBe("W16 region9+0x10 0x1");
  });

  it("never gives outside, and gives other for a malformed access", () => {
    for (const line of [
      "",
      "some other line",
      "vfio_migration (d:region0+0x0)",
      "vfio_region_write (d:region0+0x0, 0x1, 3)",
      "vfio_region_read (d:region0+0x0, 4) = 0xzz",
    ])
      expect(vfioTraceLine(line).kind).toBe("other");
    expect(
      vfioTraceLine("vfio_region_write (d:region0+0x0, 0x1, 4)").kind,
    ).toBe("entry");
  });
});
