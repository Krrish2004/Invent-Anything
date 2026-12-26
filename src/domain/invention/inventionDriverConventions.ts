import {
  PCI_FACTS,
  SERIAL_FACTS,
  VIRTIO_GPU_FACTS,
  VIRTIO_PCI_FACTS,
} from "./inventionDriverFacts.js";

/** What the driver conventions need to know about a kernel workspace; every field may be left out. */
export interface DriverConventionsInput {
  /** True when the workspace Makefile builds `drivers/*.c` into the kernel: device glue goes there, else in `arch/`. */
  readonly driversFolder?: boolean;
  /** True when the scaffold wrote `arch/frame.h` with `frame_request(name)`. */
  readonly frameHelper?: boolean;
  /** True when the scaffold wrote `arch/mmio.h` with `mmio_read8` to `mmio_write32`. */
  readonly mmioHelper?: boolean;
  /** `per-test` (the default): a frame has the name of its boot test and its checks are in `tests/boot_<name>.frame`; `per-frame`: `tests/boot_<name>.<frame>.frame`. */
  readonly frameFiles?: "per-test" | "per-frame";
}

/** The body of an example `tests/boot_<name>.qemu`: a virtio GPU as the only display. */
export const DRIVER_QEMU_EXAMPLE =
  "# -vga none: the device under test is then the only display\n-vga\nnone\n-device\nvirtio-gpu-pci\n";

/** The body of an example frame file: a 640x480 picture, red on its left half and blue on its right half. */
export const DRIVER_FRAME_EXAMPLE =
  "size 640 480\nrect 0 0 320 480 ff0000\nrect 320 0 320 480 0000ff\n";

const OPS_SKETCH = `struct x_ops {
  uint32_t (*read32)(void *ctx, uint32_t offset);
  void (*write32)(void *ctx, uint32_t offset, uint32_t value);
};

/* Returns 0, or the number of the step that failed. */
int x_start(const struct x_ops *ops, void *ctx);
`;

const C_FILE = /\.[chS]$/u;
/** A boot test or one of its side files, at the workspace root only: `tests/boot_<name>.c`, `.expect`, `.qemu`, `.frame` or `.<frame>.frame`. */
const BOOT_FILE =
  /^tests\/boot_[A-Za-z0-9_]+(?:\.c|\.expect|\.qemu|(?:\.[A-Za-z0-9_-]+)?\.frame)$/u;
/** A file under the root `src/`, but not the real kernel's `src/kmain.c`, which no host test builds. */
const LOGIC_FILE = /^src\/(?!kmain\.c$)/u;
/** A file under the root `arch/` or `drivers/`. */
const GLUE_FILE = /^(?:arch|drivers)\//u;

/** A workspace-relative path without its leading `./`, as the three patterns above read it. */
const normalize = (path: string): string => path.replace(/^(?:\.\/)+/u, "");

/** Whether a node's own goal or files concern device drivers or frame tests. */
export const isDriverWork = (work: string): boolean =>
  /(?<![\p{L}\p{N}])(?:drivers?|pci|virtio|gpu|mmio|framebuffer|display|frame checks?)(?![\p{L}\p{N}])|\.(?:qemu|frame)\b/iu.test(
    work,
  );

const PLANNER_INTRO =
  "This kernel workspace can test device drivers under QEMU: a boot test may attach devices and check what the display shows. Cut a driver into leaves by these rules, which add to the kernel conventions.";
const BUILDER_INTRO =
  "This kernel workspace tests device drivers under QEMU. These rules apply when this node is part of a driver or of its tests.";

const BOTTOM_UP_RULE =
  "Plan bottom-up, one leaf each: PCI configuration access; device lookup and the capability walk; the transport (for virtio: feature negotiation and device status); a virtqueue as pure code; the device's commands as pure encoders and checkers; the glue leaf with its boot test; then the code that draws or talks through the device.";
const QEMU_FILE_RULE =
  "A boot test attaches its devices in `tests/boot_<name>.qemu`: one QEMU argument per line, an option and its value on two lines, and `#` starts a comment line. The kernel image, the serial port, the monitor, the display and the debug log are set by the boot harness and are refused in the file. Use only what the device needs: `-device`, `-vga`, `-global`, `-m`.";
const FRAME_FORMAT_RULE =
  "The frame file holds one check per line: `size <width> <height>`, `rect <x> <y> <width> <height> <rrggbb>` (every pixel inside), `pixel <x> <y> <rrggbb>`, `count <rrggbb> <min> [<max>]` (how many pixels have exactly that colour), `sha256 <hex>` and, at most once, `tolerance <n>` (the difference per colour channel that `rect` and `pixel` allow). Colours are six hex digits without `#`, and `#` starts a comment line. Derive `size`, `rect` and `pixel` checks from the pattern the test draws, and do not use `sha256`.";
const FILES_RULE =
  'List `tests/boot_<name>.c` and its `.expect`, `.qemu` and `.frame` files in the files of the leaf that owns the boot test, never as a leaf of their own; the test_command stays `["make","boot","TEST=<name>"]`.';
const PLANNER_SOURCE_RULE =
  "Register offsets, bit values, command numbers and structure layouts are facts. Take each one from a reference file under `refs/` (this brief lists them under References when the workspace has any; for example a copy of `linux/virtio_gpu.h`) or from a numbered section of the device's specification, and name it in the knowledge sources with the basis observed: the file path with its sha256 (`refs/virtio_gpu.h sha256 <64 hex digits>`), or the specification and its section. Never write one from memory. A leaf that takes facts from a reference file depends on the leaf that pins the file (an existing leaf with source kind file). Read the reference file before you write an interface that names a register, a command or a structure.";
const BUILDER_SOURCE_RULE =
  "Register offsets, bit values, command numbers and structure layouts are facts: never write one from memory. Take each one from a reference file under `refs/` (the knowledge sources of this node name the files, for example a copy of `linux/virtio_gpu.h`) or from the numbered section of the device's specification that they name. Before you write a constant or a structure, open the reference file and copy it. Keep the header's names behind your own prefix (`VIRTIO_GPU_CMD_SET_SCANOUT` becomes `VGPU_CMD_SET_SCANOUT`), so that one file can include both. Where the host compiler can include the reference header (a Linux header on a Linux host), a host test of this leaf includes it by its relative path (`../refs/virtio_gpu.h` from a file in `tests/`) and CHECKs each of your constants, `sizeof` and `offsetof` values against it.";
const STRUCTURE_RULE =
  "Device structures use fixed-width integers only (`uint8_t` to `uint64_t`), no pointers, no `long`, no bit-fields, and explicit padding, because host tests are 64-bit and the kernel is 32-bit. Each one is followed by `_Static_assert` on its `sizeof` and on the `offsetof` of its fields, which both builds check. Kernel code is freestanding: only `stdint.h`, `stddef.h`, `stdarg.h` and `stdbool.h`; host tests may use libc.";
const DIAGNOSTICS_RULE =
  "A boot test sees only serial lines, the exit status and the frame, so a driver reports what it does. It prints one short line per step it finishes, with the values it read in hex, each line starting with the driver's name (for example `vgpu: pci 1af4:1050`, `vgpu: status 0x0f`, `vgpu: queue 0 size <n>`). On a failure it prints one line `<driver>: FAIL <step> <what it read>` and calls `qemu_exit` (`arch/qemu_exit.h`) with a code from 1 to 61 that names the step (statuses 3 to 123, which no timeout or signal reports), so that the run ends at once and not at the time limit. A device response that is not the expected one is printed with its type in hex. Expect files hold only values that the test fixes itself (ids, status values, sizes it asked for), never an address or a slot that QEMU chooses.";
const LOGIC_RULE =
  "The `src/` files of this leaf are driver logic, pure C that is built for the host tests and for the kernel. The logic never touches hardware itself (no port, no device memory, no `arch/` header): it calls a small struct of function pointers (read a register, write a register, notify) that its caller passes in, as the sketch below shows. The host test `tests/test_<name>.c` passes functions that work on a fake device kept in arrays, and checks what the logic wrote and in which order. The logic prints nothing and never calls `qemu_exit`: a logic function returns 0 or the number of the step that failed, and leaves the values it read where its caller can print them (in a result struct, or through a further pointer argument).";
const BUILDER_GLUE_RULE =
  "The hardware files of this leaf are the thin glue: they fill the logic's struct of function pointers with real port and memory access. Keep decisions out of them: what a host test can check belongs in the `src/` logic.";
const GLUE_DEVICE_RULE =
  "Find a device through PCI configuration space and never assume where its registers are. Give the device static buffers aligned to 4096 bytes; it wants physical addresses (the 32-bit scaffold runs without paging and the 64-bit one maps the first GiB one to one, so the address of a static buffer is its physical address until a leaf remaps memory). Poll first: no interrupts in a first driver. Every wait for the device has a bound and a failure path.";
const SHARED_MEMORY_RULE =
  "Memory that the device writes while the driver waits (the used ring, a response buffer) is read through a `volatile` access on every turn of a wait loop, in `src/` code too: the kernel is built with `-O2`, and the compiler may do a plain read only once.";
const MMIO_HELPERS =
  "the helpers of `arch/mmio.h` (`mmio_read8`, `mmio_read16`, `mmio_read32`, `mmio_write8`, `mmio_write16`, `mmio_write32`)";
const FRAME_HELPER =
  "Request a frame with `frame_request(name)` from `arch/frame.h`, which prints the line and waits for the byte.";
const FRAME_BY_HAND =
  "Request a frame yourself: write the bytes of the line and a newline to COM1, waiting before each byte until the port can take it, then wait until a received byte is there and read it (the ports and bits are under COM1 serial port below).";
const FACTS_RULE =
  "The sub-sections below hold hardware facts to use as they stand. In them, a name that starts with `PCI_`, `VIRTIO_` or `VRING_`, or that follows the word `struct` or `enum`, is a name of the Linux headers: look its value or its layout up in the reference file.";

const FACT_SECTIONS: readonly string[] = [
  `### PCI configuration access\n\n${PCI_FACTS}`,
  `### Virtio over PCI\n\n${VIRTIO_PCI_FACTS}`,
  `### Virtio GPU\n\n${VIRTIO_GPU_FACTS}`,
];
const SERIAL_SECTION = `### COM1 serial port\n\n${SERIAL_FACTS}`;

/** A label, then a file body or code in a fenced block; the body ends with its own newline. */
const block = (label: string, body: string, language = ""): string =>
  `${label}\n\n\`\`\`${language}\n${body}\`\`\``;

const QEMU_BLOCK = block(
  "Example `tests/boot_<name>.qemu`, for a virtio GPU:",
  DRIVER_QEMU_EXAMPLE,
);
const FRAME_BLOCK = block(
  "Example frame file, for a 640x480 picture that is red on its left half and blue on its right half:",
  DRIVER_FRAME_EXAMPLE,
);
const SKETCH_BLOCK = block(
  "The interface of driver logic, sketched in C:",
  OPS_SKETCH,
  "c",
);

const glueFolderOf = (input: DriverConventionsInput): string =>
  input.driversFolder === true ? "drivers/" : "arch/";

/** The frame file of a boot test, as the workspace names it. */
const frameFileOf = (input: DriverConventionsInput, test = "<name>"): string =>
  input.frameFiles === "per-frame"
    ? `tests/boot_${test}.<frame>.frame`
    : `tests/boot_${test}.frame`;

const splitRule = (input: DriverConventionsInput): string => {
  const glue = glueFolderOf(input);
  return `Split every driver in two. The logic (finding the device, the transport, queues, building and checking commands) is pure C in \`src/<logic>.c\` with a host test \`tests/test_<logic>.c\`. It never touches hardware itself: it calls a small struct of function pointers (read a register, write a register, notify) that its caller passes in, so that the host test drives it against a fake device kept in arrays. The thin glue that fills that struct with real port and memory access goes in \`${glue}<name>.c\`, with a boot test \`tests/boot_<name>.c\` and \`tests/boot_<name>.expect\`. Give the two files different stems (\`src/vgpu.c\` and \`${glue}vgpu_pci.c\`): both folders are on the kernel's include path.`;
};

const kernelRule = (input: DriverConventionsInput): string =>
  `The real kernel (\`src/kmain.c\`) is no boot test: plain \`make boot\` boots it, never \`TEST=kernel\`, which the Makefile refuses. Its side files carry the name \`kernel\`: \`make boot\` takes its devices from \`tests/boot_kernel.qemu\` and its frame checks from \`${frameFileOf(input, "kernel")}\`. The leaf of \`src/kmain.c\` plans them beside \`tests/boot_kernel.expect\` when the kernel uses the device.`;

const glueRule = (input: DriverConventionsInput): string => {
  const memory =
    input.mmioHelper === true
      ? MMIO_HELPERS
      : "volatile accesses of the exact width";
  return `Reach ports only through the helpers of \`arch/io.h\`, and device memory only through ${memory}. ${GLUE_DEVICE_RULE}`;
};

/** How a display test asks for a picture; `byHand` adds the port steps a builder needs when the workspace has no helper. */
const frameRule = (input: DriverConventionsInput, byHand: boolean): string => {
  const perFrame = input.frameFiles === "per-frame";
  const name = perFrame ? "<frame>" : "<name>";
  const file = frameFileOf(input);
  const spelled = byHand ? [FRAME_BY_HAND] : [];
  return [
    `A display test checks pixels: after drawing, the kernel prints the whole line \`FRAME ${name}\` on the serial port (the name is 1 to 64 letters, digits, \`_\` and \`-\`; each name once per boot) and then waits for one byte on the serial input before it draws more; the harness takes the picture, checks it and sends the byte.`,
    perFrame
      ? `A test may request several frames; the checks of each one are in \`${file}\`.`
      : `The frame name is the boot test name (\`kernel\` for the real kernel), and its checks are in \`${file}\`.`,
    ...(input.frameHelper === true ? [FRAME_HELPER] : spelled),
    "Do not enable serial receive interrupts in a test that requests a frame.",
  ].join(" ");
};

/** What a builder of a boot test needs: the two file formats and the frame request. */
const bootRules = (input: DriverConventionsInput): string[] => [
  QEMU_FILE_RULE,
  frameRule(input, true),
  FRAME_FORMAT_RULE,
];

const section = (intro: string, rules: readonly string[]): string =>
  [
    "## Driver conventions",
    "",
    intro,
    ...rules.map((rule) => `- ${rule}`),
  ].join("\n");

const matches = (files: readonly string[], pattern: RegExp): boolean =>
  files.some((file) => pattern.test(file));

/**
 * The section `## Driver conventions` of the planning brief, for a kernel workspace whose Makefile
 * runs device boot tests: how a driver is cut into leaves, tested and sourced, then the PCI, virtio
 * and virtio GPU facts as sub-sections. It has no blank line at either end.
 */
export const driverPlannerConventions = (
  input: DriverConventionsInput,
): string =>
  [
    section(PLANNER_INTRO, [
      splitRule(input),
      BOTTOM_UP_RULE,
      QEMU_FILE_RULE,
      frameRule(input, false),
      FRAME_FORMAT_RULE,
      FILES_RULE,
      kernelRule(input),
      PLANNER_SOURCE_RULE,
      STRUCTURE_RULE,
      glueRule(input),
      SHARED_MEMORY_RULE,
      DIAGNOSTICS_RULE,
      FACTS_RULE,
    ]),
    QEMU_BLOCK,
    FRAME_BLOCK,
    ...FACT_SECTIONS,
  ].join("\n\n");

/**
 * The section `## Driver conventions` of a builder brief for one leaf, or the empty string when the
 * leaf plans no `.c`, `.h` or `.S` file and no boot test file. Every other leaf gets the source,
 * structure and diagnostics rules and the hardware facts; files under `src/` (but not
 * `src/kmain.c`) add the logic rules, files under `arch/` or `drivers/` the glue rules, and a boot
 * test or one of its side files the two file formats, the frame request and the serial port facts.
 * The folders are those at the workspace root, as for boot tests (a nested `pkg/tests/boot_x.c` is
 * none), and a leading `./` is dropped. Pass every file the leaf may write, so its planned files
 * with the boot test files they imply (`plannedWithBootFiles`): a leaf that plans only `arch/x.c`
 * writes `tests/boot_x.c` too.
 */
export const driverBuilderConventions = (
  input: DriverConventionsInput & { readonly files: readonly string[] },
): string => {
  const files = input.files.map(normalize);
  const boot = matches(files, BOOT_FILE);
  if (!boot && !matches(files, C_FILE)) return "";
  const logic = matches(files, LOGIC_FILE);
  const glue = matches(files, GLUE_FILE);
  return [
    section(BUILDER_INTRO, [
      BUILDER_SOURCE_RULE,
      STRUCTURE_RULE,
      DIAGNOSTICS_RULE,
      ...(logic ? [LOGIC_RULE] : []),
      ...(glue ? [BUILDER_GLUE_RULE, glueRule(input)] : []),
      ...(logic || glue ? [SHARED_MEMORY_RULE] : []),
      ...(boot ? bootRules(input) : []),
      FACTS_RULE,
    ]),
    ...(logic ? [SKETCH_BLOCK] : []),
    ...(boot ? [QEMU_BLOCK, FRAME_BLOCK] : []),
    ...FACT_SECTIONS,
    ...(boot ? [SERIAL_SECTION] : []),
  ].join("\n\n");
};
