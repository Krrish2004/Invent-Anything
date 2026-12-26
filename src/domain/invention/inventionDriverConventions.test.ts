import { describe, expect, it } from "vitest";

import { parseBootArgs } from "./inventionBootArgs.js";
import { BOOT_FRAMES_START, feedBootFrames } from "./inventionBootRun.js";
import {
  DRIVER_FRAME_EXAMPLE,
  DRIVER_QEMU_EXAMPLE,
  driverBuilderConventions,
  driverPlannerConventions,
  type DriverConventionsInput,
} from "./inventionDriverConventions.js";
import {
  PCI_FACTS,
  SERIAL_FACTS,
  VIRTIO_GPU_FACTS,
  VIRTIO_PCI_FACTS,
} from "./inventionDriverFacts.js";
import { parseFrameExpectation } from "./inventionFrameExpect.js";

const HEADING = "## Driver conventions\n\n";
const PLANNER_START = `${HEADING}This kernel workspace can test device drivers`;
const BUILDER_START = `${HEADING}This kernel workspace tests device drivers`;
const FRAME_FILE = "boot_x.frame";
const FRAME_LINE = "FRAME <name>";
const FRAME_FORMAT = "`rect <x> <y> <width> <height> <rrggbb>`";
const QEMU_FORMAT = "one QEMU argument per line";
const LOGIC = "The `src/` files of this leaf are driver logic";
const GLUE = "The hardware files of this leaf are the thin glue";
const SHARED = "on every turn of a wait loop";
const SKETCH = "int x_start(const struct x_ops *ops, void *ctx);";
const BY_HAND = "Request a frame yourself";
const MMIO = "`arch/mmio.h`";
const FACTS = `### PCI configuration access\n\n${PCI_FACTS}\n\n### Virtio over PCI\n\n${VIRTIO_PCI_FACTS}\n\n### Virtio GPU\n\n${VIRTIO_GPU_FACTS}`;
const SERIAL = `\n\n### COM1 serial port\n\n${SERIAL_FACTS}`;
const BOOT_TEST = [
  "tests/boot_x.c",
  "tests/boot_x.expect",
  "tests/boot_x.frame",
];

const builder = (
  files: readonly string[],
  input: DriverConventionsInput = {},
): string => driverBuilderConventions({ ...input, files });

const expectAll = (text: string, parts: readonly string[]): void => {
  for (const part of parts) expect(text, part).toContain(part);
};

const expectNone = (text: string, parts: readonly string[]): void => {
  for (const part of parts) expect(text, part).not.toContain(part);
};

describe("driverPlannerConventions", () => {
  it("starts with the heading and names the folders, the side files and the rules", () => {
    const text = driverPlannerConventions({});
    expect(text.startsWith(PLANNER_START)).toBe(true);
    expectAll(text, [
      "`src/<logic>.c`",
      "`tests/test_<logic>.c`",
      "`arch/<name>.c`",
      "`tests/boot_<name>.qemu`",
      "`tests/boot_<name>.frame`",
      "`refs/`",
      "with the basis observed",
      "`_Static_assert`",
      "`<driver>: FAIL <step> <what it read>`",
      "Plan bottom-up, one leaf each: PCI configuration access;",
      'the test_command stays `["make","boot","TEST=<name>"]`',
      "never as a leaf of their own",
      "`tests/boot_kernel.qemu`",
      "is no boot test: plain `make boot` boots it, never `TEST=kernel`",
      "Read the reference file before you write an interface",
      SHARED,
      QEMU_FORMAT,
      FRAME_FORMAT,
      `\`${FRAME_LINE}\``,
    ]);
  });

  it("ends with the PCI, virtio and GPU facts as sub-sections, without the serial port", () => {
    const text = driverPlannerConventions({});
    expect(text.endsWith(`\n\n${FACTS}`)).toBe(true);
    expect(text).not.toContain("COM1");
    expectNone(text, [LOGIC, GLUE, SKETCH, BY_HAND]);
  });

  it("shows both example files in fenced blocks", () => {
    const text = driverPlannerConventions({});
    expect(text).toContain(`:\n\n\`\`\`\n${DRIVER_QEMU_EXAMPLE}\`\`\`\n\n`);
    expect(text).toContain(`:\n\n\`\`\`\n${DRIVER_FRAME_EXAMPLE}\`\`\`\n\n`);
  });

  it("sends glue to drivers/ only when the workspace builds that folder", () => {
    const plain = driverPlannerConventions({});
    expect(plain).not.toContain("drivers/");
    expect(driverPlannerConventions({ driversFolder: false })).toBe(plain);
    const text = driverPlannerConventions({ driversFolder: true });
    expectAll(text, ["goes in `drivers/<name>.c`", "`drivers/vgpu_pci.c`"]);
    expectNone(text, ["`arch/<name>.c`", "`arch/vgpu_pci.c`"]);
    expect(text).toContain("`arch/io.h`");
  });

  it("names the frame helper only when the scaffold wrote it", () => {
    const plain = driverPlannerConventions({});
    expectNone(plain, ["frame_request", "arch/frame.h", BY_HAND]);
    expect(plain).toContain("waits for one byte on the serial input");
    const text = driverPlannerConventions({ frameHelper: true });
    expectAll(text, ["`frame_request(name)`", "`arch/frame.h`"]);
    expect(text).toContain("Do not enable serial receive interrupts");
    expect(plain).toContain("Do not enable serial receive interrupts");
  });

  it("names the memory helpers only when the scaffold wrote them", () => {
    const plain = driverPlannerConventions({});
    expect(plain).toContain("volatile accesses of the exact width");
    expect(plain).not.toContain("mmio_");
    const text = driverPlannerConventions({ mmioHelper: true });
    expectAll(text, [MMIO, "`mmio_read8`", "`mmio_read16`", "`mmio_read32`"]);
    expectAll(text, ["`mmio_write8`", "`mmio_write16`", "`mmio_write32`"]);
    expect(text).not.toContain("volatile accesses");
  });

  it("names the frame file after the test, or after the test and the frame", () => {
    const plain = driverPlannerConventions({});
    expect(driverPlannerConventions({ frameFiles: "per-test" })).toBe(plain);
    expectAll(plain, [
      "The frame name is the boot test name",
      "`tests/boot_kernel.frame`",
    ]);
    expect(plain).not.toContain("<frame>");
    const text = driverPlannerConventions({ frameFiles: "per-frame" });
    expectAll(text, [
      "`FRAME <frame>`",
      "`tests/boot_<name>.<frame>.frame`",
      "`tests/boot_kernel.<frame>.frame`",
    ]);
    expectNone(text, ["`tests/boot_<name>.frame`", `\`${FRAME_LINE}\``]);
  });
});

describe("driverBuilderConventions", () => {
  it("is empty for a leaf with no C file and no boot test file", () => {
    expect(builder(["docs/driver.md"])).toBe("");
    expect(builder([])).toBe("");
    expect(builder(["src/notes.md", "refs/virtio_gpu.txt"])).toBe("");
    expect(builder(["tests/boot_x.expected", "src/x.cpp"])).toBe("");
  });

  it("gives every C leaf the source, structure and diagnostics rules and the facts", () => {
    for (const file of ["lib/x.c", "src/kmain.c", "arch/isr.S", "src/x.h"]) {
      const text = builder([file]);
      expect(text.startsWith(BUILDER_START), file).toBe(true);
      expectAll(text, [
        "never write one from memory",
        "open the reference file and copy it",
        "`VGPU_CMD_SET_SCANOUT`",
        "CHECKs each of your constants, `sizeof` and `offsetof` values",
        "`_Static_assert`",
        "`<driver>: FAIL <step> <what it read>`",
        "a code from 1 to 61",
      ]);
      expect(text.endsWith(`\n\n${FACTS}`), file).toBe(true);
    }
  });

  it("adds the logic rules and the sketch for files under src/, and no frame format", () => {
    const text = builder(["src/vgpu.c", "src/vgpu.h", "tests/test_vgpu.c"]);
    expectAll(text, [
      LOGIC,
      "a fake device kept in arrays",
      "never calls `qemu_exit`",
      "returns 0 or the number of the step that failed",
      "/* Returns 0, or the number of the step that failed. */",
      SHARED,
      "struct x_ops {",
      "uint32_t (*read32)(void *ctx, uint32_t offset);",
      "void (*write32)(void *ctx, uint32_t offset, uint32_t value);",
      SKETCH,
    ]);
    expectNone(text, [GLUE, FRAME_FORMAT, QEMU_FORMAT, FRAME_LINE, "COM1"]);
    expectNone(text, [DRIVER_QEMU_EXAMPLE, DRIVER_FRAME_EXAMPLE]);
    const sketch = text.split("```c\n")[1]?.split("```")[0] ?? "";
    expect(sketch.split("\n").length).toBeLessThanOrEqual(9);
    expect(sketch.endsWith(`${SKETCH}\n`)).toBe(true);
  });

  it("leaves the logic rules out for src/kmain.c, which no host test builds", () => {
    expectNone(builder(["src/kmain.c"]), [LOGIC, GLUE, SKETCH, SHARED]);
    const kernel = builder(["src/kmain.c", "tests/boot_kernel.expect"]);
    expectAll(kernel, [QEMU_FORMAT, FRAME_FORMAT]);
    expect(kernel).not.toContain(LOGIC);
    expect(builder(["src/kmain.c", "src/draw.c"])).toContain(LOGIC);
  });

  it("adds the glue rules for files under arch/ or drivers/", () => {
    const files = ["arch/vgpu_pci.c", "drivers/vgpu_pci.c", "arch/a.S"];
    for (const file of files) {
      const text = builder([file]);
      expectAll(text, [
        GLUE,
        "the helpers of `arch/io.h`",
        "volatile accesses of the exact width",
        "Find a device through PCI configuration space",
        "static buffers aligned to 4096 bytes",
        "Poll first: no interrupts in a first driver",
        "Every wait for the device has a bound and a failure path",
        SHARED,
      ]);
      expectNone(text, [LOGIC, SKETCH, FRAME_FORMAT, MMIO]);
    }
    const helped = builder(["arch/vgpu_pci.c"], { mmioHelper: true });
    expectAll(helped, [MMIO, "`mmio_write32`"]);
    expect(helped).not.toContain("volatile accesses");
  });

  it("adds both file formats, the frame request and the serial facts for a boot test", () => {
    const text = builder(BOOT_TEST);
    expectAll(text, [
      QEMU_FORMAT,
      FRAME_FORMAT,
      `\`${FRAME_LINE}\``,
      "`tests/boot_<name>.frame`",
      BY_HAND,
      "Do not enable serial receive interrupts",
      "do not use `sha256`",
      `\`\`\`\n${DRIVER_QEMU_EXAMPLE}\`\`\``,
      `\`\`\`\n${DRIVER_FRAME_EXAMPLE}\`\`\``,
      "0x3FD",
    ]);
    expect(text.endsWith(`\n\n${FACTS}${SERIAL}`)).toBe(true);
    expectNone(text, [LOGIC, GLUE, SKETCH, SHARED, "frame_request"]);
  });

  it("counts every side file of a boot test, alone too", () => {
    for (const file of [
      "tests/boot_x.c",
      "tests/boot_x.expect",
      "tests/boot_x.qemu",
      "tests/boot_x.frame",
      "tests/boot_x.gpu-1.frame",
      "tests/boot_kernel.frame",
    ])
      expect(builder([file]), file).toContain(FRAME_FORMAT);
    expect(builder(["kernel/tests/boot_kernel.frame"])).toBe("");
    expect(builder(["tests/test_x.c"])).not.toContain(FRAME_FORMAT);
    expect(builder(["tests/boot_x.h"])).not.toContain(FRAME_FORMAT);
  });

  it("reads the folders at the workspace root, with or without a leading ./", () => {
    const nested = builder(["p/src/x.c", "p/arch/y.c", "p/tests/boot_y.c"]);
    expect(nested.startsWith(BUILDER_START)).toBe(true);
    expectNone(nested, [LOGIC, GLUE, SHARED, FRAME_FORMAT]);
    const dotted = builder(["./src/x.c", "./arch/y.c", "./tests/boot_y.c"]);
    expectAll(dotted, [LOGIC, GLUE, SHARED, FRAME_FORMAT]);
    expect(builder(["./src/kmain.c"])).not.toContain(LOGIC);
  });

  it("calls the frame helper when the scaffold wrote it, and names the per-frame file", () => {
    const helped = builder(BOOT_TEST, { frameHelper: true });
    expectAll(helped, ["`frame_request(name)`", "`arch/frame.h`", "0x3FD"]);
    expect(helped).not.toContain(BY_HAND);
    const perFrame = builder(BOOT_TEST, { frameFiles: "per-frame" });
    expectAll(perFrame, [
      "`FRAME <frame>`",
      "`tests/boot_<name>.<frame>.frame`",
    ]);
    expect(perFrame).not.toContain("`tests/boot_<name>.frame`");
  });

  it("joins the rules of a leaf that holds logic, glue and a boot test", () => {
    const text = builder(["src/vgpu.c", "arch/vgpu_pci.c", ...BOOT_TEST]);
    const places = [LOGIC, GLUE, QEMU_FORMAT, FRAME_FORMAT, SKETCH, FACTS];
    const found = places.map((part) => text.indexOf(part));
    expect(found.every((place) => place > 0)).toBe(true);
    expect(found).toEqual(found.toSorted((a, b) => a - b));
  });
});

describe("the driver texts", () => {
  const inputs: readonly DriverConventionsInput[] = [
    {},
    { driversFolder: true, frameHelper: true, mmioHelper: true },
    { frameFiles: "per-frame" },
  ];
  const texts = inputs.flatMap((input) => [
    driverPlannerConventions(input),
    builder(["src/vgpu.c"], input),
    builder(["arch/vgpu_pci.c"], input),
    builder(BOOT_TEST, input),
    builder(["src/vgpu.c", "drivers/vgpu_pci.c", ...BOOT_TEST], input),
  ]);

  it("neither start nor end with a newline, and hold no doubled blank line", () => {
    expect(texts).toHaveLength(15);
    for (const text of texts) {
      expect(text.startsWith(HEADING)).toBe(true);
      expect(text).toBe(text.trim());
      expect(text).not.toContain("\n\n\n");
    }
  });

  it("show the example files as they are", () => {
    expect(DRIVER_QEMU_EXAMPLE.split("\n")).toEqual([
      expect.stringMatching(/^# .*only display$/u),
      "-vga",
      "none",
      "-device",
      "virtio-gpu-pci",
      "",
    ]);
    expect(DRIVER_FRAME_EXAMPLE.split("\n")).toEqual([
      expect.stringMatching(/^size \d+ \d+$/u),
      expect.stringMatching(/^rect /u),
      expect.stringMatching(/^rect /u),
      "",
    ]);
  });
});

describe("the driver texts and the boot harness", () => {
  it("gives an argument example that the harness accepts", () => {
    expect(parseBootArgs(DRIVER_QEMU_EXAMPLE)).toEqual({
      ok: true,
      value: ["-vga", "none", "-device", "virtio-gpu-pci"],
    });
  });

  it("recommends only options the harness passes on, and warns of ones it refuses", () => {
    const text = driverPlannerConventions({});
    const list =
      /Use only what the device needs: ([^.]*)\./u.exec(text)?.[1] ?? "";
    const options = [...list.matchAll(/`(-[A-Za-z-]+)`/gu)].map(
      (found) => found[1] ?? "",
    );
    expect(options).toEqual(["-device", "-vga", "-global", "-m"]);
    for (const option of options)
      expect(parseBootArgs(`${option}\nx\n`).ok, option).toBe(true);
    expect(text).toContain(
      "The kernel image, the serial port, the monitor, the display and the debug log are set by the boot harness and are refused in the file.",
    );
    for (const option of ["-kernel", "-serial", "-monitor", "-display", "-D"])
      expect(parseBootArgs(`${option}\nx\n`).ok, option).toBe(false);
    expect(parseBootArgs("-m 64\n").ok).toBe(false);
  });

  it("gives a frame example that the harness reads as three checks", () => {
    const parsed = parseFrameExpectation(DRIVER_FRAME_EXAMPLE, FRAME_FILE);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value.checks.map((check) => check.kind)).toEqual([
      "size",
      "rect",
      "rect",
    ]);
    expect(parsed.value.tolerance).toBe(0);
  });

  it("names every check line of the frame format as the harness reads it", () => {
    const text = builder(BOOT_TEST);
    const lines = [
      "size 640 480",
      "rect 0 0 320 480 ff0000",
      "pixel 10 10 ff0000",
      "count ff0000 100 200",
      `sha256 ${"ab".repeat(32)}`,
      "tolerance 8",
    ];
    for (const line of lines)
      expect(text, line).toContain(`\`${line.split(" ")[0] ?? ""} <`);
    const parsed = parseFrameExpectation(lines.join("\n"), FRAME_FILE);
    expect(parsed.ok).toBe(true);
    expect(parseFrameExpectation("pixel 1 1 #ff0000", "f").ok).toBe(false);
  });

  it("describes a frame request that the harness answers", () => {
    expect(builder(BOOT_TEST)).toContain(`the whole line \`${FRAME_LINE}\``);
    const line = FRAME_LINE.replace("<name>", "gpu");
    const step = feedBootFrames(BOOT_FRAMES_START, `${line}\n`);
    expect(step.requests).toEqual([{ kind: "capture", name: "gpu" }]);
    const longLine = `FRAME ${"a".repeat(65)}\n`;
    const long = feedBootFrames(BOOT_FRAMES_START, longLine);
    expect(long.requests[0]?.kind).toBe("refused");
    const twice = feedBootFrames(step.state, `${line}\n`);
    expect(twice.requests[0]?.kind).toBe("refused");
  });
});
