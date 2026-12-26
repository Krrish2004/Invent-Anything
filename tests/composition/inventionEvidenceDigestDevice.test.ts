import { describe, expect, it } from "vitest";
import {
  devicetreeSchema,
  inspectDevicetreeInputSchema,
} from "../../src/domain/firmware/devicetree.js";
import { DEVICE_DIGESTS } from "../../src/domain/invention/inventionEvidenceDigestDevice.js";
import {
  cells,
  devicetreeFixture,
  dtString,
} from "../../src/firmware/devicetree/Devicetree.fixture.js";
import { parseDevicetree } from "../../src/firmware/devicetree/DevicetreeParser.js";

const path = "/board.dtb";

// The payload REA's parser really makes from blob bytes, checked by the result schema.
const inspected = (bytes: Buffer): unknown =>
  devicetreeSchema.parse(
    parseDevicetree(
      bytes,
      { path, sha256: "ab".repeat(32), bytes: bytes.length },
      inspectDevicetreeInputSchema.parse({ path }),
    ),
  );

describe("DEVICE_DIGESTS.inspect_devicetree on parsed blobs", () => {
  const digest = DEVICE_DIGESTS.inspect_devicetree;

  it.each([16, 17])(
    "drafts the facts of a version %s blob parsed from bytes",
    (version) => {
      const blob = devicetreeFixture(undefined, version);
      expect(digest(inspected(blob))).toEqual({
        shape: "flattened devicetree",
        does: [
          'board model: "Test board"',
          'board compatible: "test,board"',
          'bootargs: "console=ttyS0"',
          'stdout-path: "serial0"',
        ],
        works: [
          "/serial@1000: reg 0x1000 +0x100",
          "aliases: serial0 -> /serial@1000",
          "memory reservations: 0x80000000 +0x1000",
          "devicetree nodes: 5",
        ],
        gaps: ["inspect_devicetree: 1 phandle reference with no target node"],
      });
    },
  );

  it("drafts where a device's register block is mapped", () => {
    const blob = devicetreeFixture({
      name: "",
      properties: { "#address-cells": cells(2), "#size-cells": cells(1) },
      children: [
        {
          name: "gpu@a003000",
          properties: {
            compatible: dtString("virtio,mmio"),
            reg: cells(0, 0x0a003000, 0x200),
          },
        },
        { name: "memory@40000000", properties: { reg: cells(1) } },
      ],
    });
    const made = digest(inspected(blob));
    expect(made?.does).toEqual([]);
    expect(made?.works).toEqual([
      '/gpu@a003000: compatible "virtio,mmio"; reg 0xa003000 +0x200',
      "memory reservations: 0x80000000 +0x1000",
      "devicetree nodes: 3",
    ]);
    expect(made?.gaps).toEqual([]);
  });
});
