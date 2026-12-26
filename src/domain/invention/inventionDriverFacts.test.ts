import { describe, expect, it } from "vitest";

import {
  PCI_FACTS,
  SERIAL_FACTS,
  VIRTIO_GPU_FACTS,
  VIRTIO_PCI_FACTS,
} from "./inventionDriverFacts.js";

const ALL = [PCI_FACTS, VIRTIO_PCI_FACTS, VIRTIO_GPU_FACTS, SERIAL_FACTS];

const expectAll = (text: string, parts: readonly string[]): void => {
  for (const part of parts) expect(text, part).toContain(part);
};

/** Every hex number a text holds. */
const hexNumbersOf = (text: string): Set<string> =>
  new Set(text.match(/0x[0-9A-Fa-f]+/gu) ?? []);

describe("PCI_FACTS", () => {
  it("holds the two ports, the address word and the empty-slot vendor id", () => {
    expectAll(PCI_FACTS, [
      "CONFIG_ADDRESS at 0xCF8",
      "CONFIG_DATA at 0xCFC",
      "0x80000000 | (bus << 16) | (device << 11) | (function << 8) | (offset & 0xFC)",
      "vendor id 0xFFFF",
      "outb at 0xCFC + (offset & 3)",
      "outw at 0xCFC + (offset & 2)",
    ]);
  });

  it("names the registers and bits by their pci_regs.h names", () => {
    expectAll(PCI_FACTS, [
      "pci_regs.h",
      "PCI_VENDOR_ID",
      "PCI_DEVICE_ID",
      "PCI_COMMAND,",
      "PCI_COMMAND_MEMORY",
      "PCI_COMMAND_MASTER",
      "PCI_STATUS,",
      "PCI_STATUS_CAP_LIST",
      "PCI_HEADER_TYPE",
      "PCI_CAPABILITY_LIST",
      "PCI_CAP_ID_VNDR",
      "PCI_BASE_ADDRESS_0",
      "PCI_BASE_ADDRESS_MEM_TYPE_64",
    ]);
  });

  it("holds no hex number but the fixed ones", () => {
    expect(hexNumbersOf(PCI_FACTS)).toEqual(
      new Set(["0x80000000", "0xCF8", "0xCFC", "0xFC", "0xFFFF"]),
    );
  });
});

describe("VIRTIO_PCI_FACTS", () => {
  it("holds the vendor id and the device id ranges", () => {
    expectAll(VIRTIO_PCI_FACTS, [
      "vendor id 0x1AF4",
      "device id 0x1040 plus its virtio device type",
      "0x1000 to 0x103F are transitional",
    ]);
    expect(hexNumbersOf(VIRTIO_PCI_FACTS)).toEqual(
      new Set(["0x1000", "0x103F", "0x1040", "0x1AF4"]),
    );
  });

  it("names the capabilities, the status bits and the common configuration fields", () => {
    expectAll(VIRTIO_PCI_FACTS, [
      "virtio_ids.h",
      "virtio_pci.h",
      "virtio_config.h",
      "PCI_CAP_ID_VNDR",
      "struct virtio_pci_cap ",
      "cfg_type",
      "VIRTIO_PCI_CAP_COMMON_CFG",
      "VIRTIO_PCI_CAP_NOTIFY_CFG",
      "VIRTIO_PCI_CAP_ISR_CFG",
      "VIRTIO_PCI_CAP_DEVICE_CFG",
      "struct virtio_pci_common_cfg",
      "device_status",
      "VIRTIO_CONFIG_S_ACKNOWLEDGE",
      "VIRTIO_CONFIG_S_DRIVER ",
      "device_feature_select",
      "guest_feature_select",
      "VIRTIO_F_VERSION_1, which is feature bit number 32",
      "VIRTIO_CONFIG_S_FEATURES_OK",
      "VIRTIO_CONFIG_S_DRIVER_OK",
      "VIRTIO_CONFIG_S_FAILED",
    ]);
  });

  it("names the queue fields, the ring structures and the notify rule", () => {
    expectAll(VIRTIO_PCI_FACTS, [
      "queue_select",
      "queue_size (0 means there is no such queue)",
      "queue_desc, queue_avail and queue_used",
      "queue_enable",
      "virtio_ring.h",
      "struct vring_desc",
      "struct vring_avail",
      "struct vring_used",
      "VRING_DESC_F_WRITE",
      "VRING_DESC_F_NEXT",
      "queue_notify_off times notify_off_multiplier",
      "struct virtio_pci_notify_cap",
      "little-endian",
    ]);
  });

  it("puts the start-up steps in the order the device expects", () => {
    const steps = [
      "write 0 to device_status",
      "VIRTIO_CONFIG_S_ACKNOWLEDGE",
      "VIRTIO_CONFIG_S_DRIVER ",
      "read the device features",
      "write the subset the driver accepts",
      "VIRTIO_CONFIG_S_FEATURES_OK",
      "set up the queues",
      "VIRTIO_CONFIG_S_DRIVER_OK",
    ];
    const places = steps.map((step) => VIRTIO_PCI_FACTS.indexOf(step));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual(places.toSorted((a, b) => a - b));
  });
});

describe("VIRTIO_GPU_FACTS", () => {
  it("holds the device id and the two queues", () => {
    expectAll(VIRTIO_GPU_FACTS, [
      "VIRTIO_ID_GPU, so the PCI device id is 0x1050",
      "Queue 0 carries control commands and queue 1 cursor commands",
    ]);
    expect(hexNumbersOf(VIRTIO_GPU_FACTS)).toEqual(new Set(["0x1050"]));
  });

  it("names the header, the responses and the commands that show a picture, in order", () => {
    const commands = [
      "VIRTIO_GPU_CMD_GET_DISPLAY_INFO",
      "VIRTIO_GPU_CMD_RESOURCE_CREATE_2D",
      "VIRTIO_GPU_CMD_RESOURCE_ATTACH_BACKING",
      "VIRTIO_GPU_CMD_SET_SCANOUT",
      "VIRTIO_GPU_CMD_TRANSFER_TO_HOST_2D",
      "VIRTIO_GPU_CMD_RESOURCE_FLUSH",
    ];
    expectAll(VIRTIO_GPU_FACTS, [
      "virtio_gpu.h",
      "struct virtio_gpu_ctrl_hdr",
      "VIRTIO_GPU_RESP_OK_",
      "VIRTIO_GPU_RESP_ERR_",
      "enum virtio_gpu_formats",
      "struct virtio_gpu_mem_entry",
      "VIRTIO_GPU_FORMAT_B8G8R8X8_UNORM stores blue first",
      ...commands,
    ]);
    const places = commands.map((name) => VIRTIO_GPU_FACTS.indexOf(name));
    expect(places).toEqual(places.toSorted((a, b) => a - b));
  });
});

describe("SERIAL_FACTS", () => {
  it("holds the COM1 ports and the two status bits", () => {
    expectAll(SERIAL_FACTS, [
      "COM1 is at I/O port 0x3F8",
      "line status register is at port 0x3FD",
      "Bit 5 of that register means a byte may be written",
      "bit 0 means a received byte waits to be read",
    ]);
    expect(hexNumbersOf(SERIAL_FACTS)).toEqual(new Set(["0x3F8", "0x3FD"]));
  });
});

describe("the driver facts", () => {
  it("are lists of one bullet per line, with no blank line", () => {
    for (const text of ALL)
      for (const line of text.split("\n"))
        expect(line.startsWith("- "), line).toBe(true);
  });

  it("hold no TODO, FIXME or HACK marker", () => {
    for (const text of ALL)
      expect(/\b(?:TODO|FIXME|HACK)\b/u.test(text)).toBe(false);
  });
});
