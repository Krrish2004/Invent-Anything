import { describe, expect, it } from "vitest";
import {
  KERNEL_EXPECT,
  bootExpectPath,
  bootRunnerCommand,
  bootSideFiles,
  bootTestFilesOfCommand,
  bootTestFilesOfRun,
  bootTestName,
  impliedBootFiles,
  isBootExpectFile,
  isBootSideFile,
  ownsKernelMain,
  withBootExpects,
} from "./inventionBootTestCommand.js";

const MAKE = ["make", "test"];

describe("boot test names and expect files", () => {
  it("names exactly tests/boot_<name>.c at the workspace root", () => {
    expect(bootTestName("tests/boot_serial.c")).toBe("serial");
    expect(bootTestName("tests/boot_idt_stubs2.c")).toBe("idt_stubs2");
    expect(bootTestName("tests/boot_A.c")).toBe("A");
  });

  it.each([
    "pkg/tests/boot_x.c",
    "tests/sub/boot_x.c",
    "tests/boot_my-uart.c",
    "tests/boot_a.b.c",
    "tests/boot_.c",
    "tests/boot_x.S",
    "tests/boot_x.expect",
    "tests/test_x.c",
    "boot_x.c",
    "arch/x.c",
  ])("has no boot test name for %s", (path) => {
    expect(bootTestName(path)).toBeUndefined();
  });

  it("reserves the name kernel for the real kernel", () => {
    expect(KERNEL_EXPECT).toBe("tests/boot_kernel.expect");
    expect(bootTestName("tests/boot_kernel.c")).toBeUndefined();
    expect(bootExpectPath("tests/boot_kernel.c")).toBeUndefined();
    expect(isBootExpectFile(KERNEL_EXPECT)).toBe(true);
  });

  it("knows an expect file only as tests/boot_<name>.expect at the root", () => {
    expect(isBootExpectFile("tests/boot_serial.expect")).toBe(true);
    for (const path of [
      "pkg/tests/boot_serial.expect",
      "tests/boot_my-uart.expect",
      "tests/boot_.expect",
      "tests/serial.expect",
      "tests/boot_serial.c",
      "tests/golden/boot_serial.expect",
    ])
      expect(isBootExpectFile(path), path).toBe(false);
  });

  it("maps a boot test to its expect file and nothing else", () => {
    expect(bootExpectPath("tests/boot_a.c")).toBe("tests/boot_a.expect");
    expect(bootExpectPath("tests/test_fmt.c")).toBeUndefined();
    expect(bootExpectPath("pkg/tests/boot_a.c")).toBeUndefined();
    expect(bootExpectPath("tests/boot_a.expect")).toBeUndefined();
  });

  it("adds the expect file of each boot test after the tests, once", () => {
    const tests = ["tests/test_fmt.c", "tests/boot_a.c", "tests/boot_b.c"];
    expect(withBootExpects(tests)).toEqual([
      ...tests,
      "tests/boot_a.expect",
      "tests/boot_b.expect",
    ]);
    const twice = ["tests/boot_a.c", "tests/boot_a.expect", "tests/boot_a.c"];
    expect(withBootExpects(twice)).toEqual([
      "tests/boot_a.c",
      "tests/boot_a.expect",
    ]);
    expect(withBootExpects(["src/a.test.ts"])).toEqual(["src/a.test.ts"]);
    expect(withBootExpects([])).toEqual([]);
  });
});

describe("bootTestFilesOfCommand", () => {
  const pair = ["tests/boot_x.c", "tests/boot_x.expect"];
  const boot = (...words: string[]) =>
    bootTestFilesOfCommand(["make", "boot", ...words]);

  it("names both files of make boot TEST=x", () => {
    expect(boot("TEST=x")).toEqual(pair);
  });

  it("names the kernel expect file for plain make boot and an empty TEST", () => {
    expect(boot()).toEqual([KERNEL_EXPECT]);
    expect(boot("TEST=")).toEqual([KERNEL_EXPECT]);
  });

  it("allows further words only when each is a make variable", () => {
    expect(boot("BOOT_TIMEOUT=60", "TEST=x")).toEqual(pair);
    expect(boot("TEST=x", "BOOT_TIMEOUT=60")).toEqual(pair);
    expect(boot("BOOT_TIMEOUT=60")).toEqual([KERNEL_EXPECT]);
    expect(boot("TEST=x", "kernel")).toEqual([]);
    expect(boot("TEST=x", "-k")).toEqual([]);
    expect(boot("-C", "k", "TEST=x")).toEqual([]);
  });

  it("takes the last TEST, as make does", () => {
    expect(boot("TEST=a", "TEST=x")).toEqual(pair);
    expect(boot("TEST=x", "TEST=")).toEqual([KERNEL_EXPECT]);
  });

  it("names no file for a name that is no boot test name", () => {
    expect(boot("TEST=my-uart")).toEqual([]);
    expect(boot("TEST=../x")).toEqual([]);
    expect(boot("TEST=kernel")).toEqual([]);
  });

  it("names no file for any other command, or without one", () => {
    for (const command of [
      ["make", "-C", "k", "boot", "TEST=x"],
      ["make", "test", "TEST=x"],
      ["gmake", "boot", "TEST=x"],
      ["sh", "-c", "make boot TEST=x"],
      ["make"],
      [],
    ])
      expect(bootTestFilesOfCommand(command), command.join(" ")).toEqual([]);
    expect(bootTestFilesOfCommand(undefined)).toEqual([]);
  });
});

describe("ownsKernelMain and impliedBootFiles", () => {
  it("maps root drivers and host tools to boot tests", () => {
    expect(impliedBootFiles(["drivers/gpu.S", "tools/gpu.c"])).toEqual([
      "tests/boot_gpu.c",
      "tests/boot_gpu.expect",
    ]);
    expect(impliedBootFiles(["tools/kernel.c"])).toEqual([KERNEL_EXPECT]);
    expect(
      impliedBootFiles([
        "drivers/sub/gpu.c",
        "tools/gpu.h",
        "drivers/kernel.c",
      ]),
    ).toEqual([]);
  });

  it("sees the real kernel only as the root src/kmain.c", () => {
    const others = ["pkg/src/kmain.c", "src/kmain.h", "kmain.c"];
    expect(ownsKernelMain(["arch/x.c", "src/kmain.c"])).toBe(true);
    expect(ownsKernelMain(others)).toBe(false);
    expect(ownsKernelMain([])).toBe(false);
  });

  it("implies the boot test and its expect file for root arch sources", () => {
    expect(impliedBootFiles(["arch/serial.c", "arch/serial.h"])).toEqual([
      "tests/boot_serial.c",
      "tests/boot_serial.expect",
    ]);
    expect(impliedBootFiles(["arch/idt.S", "arch/isr.s"])).toEqual([
      "tests/boot_idt.c",
      "tests/boot_idt.expect",
      "tests/boot_isr.c",
      "tests/boot_isr.expect",
    ]);
  });

  it("implies nothing for the reserved stem, bad names and other folders", () => {
    const files = [
      "arch/kernel.c",
      "arch/my-uart.c",
      "arch/linker.ld",
      "arch/sub/x.c",
      "myarch/x.c",
      "pkg/arch/x.c",
      "src/fmt.c",
      "tests/test_fmt.c",
      "tests/boot_x.expect",
    ];
    expect(impliedBootFiles(files)).toEqual([]);
  });

  it("implies the expect file of a boot test and of the real kernel", () => {
    expect(impliedBootFiles(["tests/boot_a.c"])).toEqual([
      "tests/boot_a.expect",
    ]);
    expect(impliedBootFiles(["src/kmain.c", "src/fmt.c"])).toEqual([
      KERNEL_EXPECT,
    ]);
  });

  it("adds the files of the boot command, first seen first and once", () => {
    const pair = ["tests/boot_x.c", "tests/boot_x.expect"];
    const command = ["make", "boot", "TEST=x"];
    expect(impliedBootFiles(["src/fmt.c"], command)).toEqual(pair);
    expect(impliedBootFiles(["arch/x.c"], command)).toEqual(pair);
    expect(impliedBootFiles(["arch/x.c"], ["npm", "test"])).toEqual(pair);
    expect(impliedBootFiles(["arch/x.c"], ["make", "boot"])).toEqual([
      ...pair,
      KERNEL_EXPECT,
    ]);
  });

  it("returns the implied files only, also when the input lists them", () => {
    const pair = ["tests/boot_x.c", "tests/boot_x.expect"];
    const command = ["make", "boot", "TEST=x"];
    expect(impliedBootFiles(["arch/x.c", ...pair])).toEqual(pair);
    expect(impliedBootFiles(pair)).toEqual(["tests/boot_x.expect"]);
    expect(impliedBootFiles(["tests/boot_x.c"], command)).toEqual([
      "tests/boot_x.expect",
      "tests/boot_x.c",
    ]);
    expect(impliedBootFiles([])).toEqual([]);
  });
});

describe("boot side files", () => {
  it("recognizes default and named frames, QEMU arguments and boot policies", () => {
    for (const file of [
      "tests/boot_x.qemu",
      "tests/boot_x.frame",
      "tests/boot_x.after-init.frame",
      "tests/boot_x.repeat",
      "tests/boot_x.sweep",
      "tests/boot_x.trace",
      "tests/boot_x.tests",
      "tests/boot_x.dialog",
      "tests/boot_x.image",
      "tests/boot_kernel.shot.frame",
    ])
      expect(isBootSideFile(file), file).toBe(true);
    for (const file of [
      "pkg/tests/boot_x.frame",
      "tests/boot_my-uart.frame",
      "tests/boot_x.shot.qemu",
      "tests/boot_x.first.second.frame",
    ])
      expect(isBootSideFile(file), file).toBe(false);
  });

  it("derives optional side files from source paths and explicit boot commands", () => {
    expect(
      bootSideFiles(["drivers/x.c", "src/kmain.c"], ["make", "boot", "TEST=x"]),
    ).toEqual([
      "tests/boot_x.qemu",
      "tests/boot_x.frame",
      "tests/boot_kernel.qemu",
      "tests/boot_kernel.frame",
    ]);
    expect(bootSideFiles(["src/x.c"])).toEqual([]);
  });
});

describe("bootRunnerCommand", () => {
  const nested = ["make", "-C", "k", "test"];

  it("keeps boot side inputs out of shell commands that mix host and boot tests", () => {
    expect(
      bootRunnerCommand(MAKE, [
        "tests/test_serial.c",
        "tests/boot_serial.c",
        "tests/boot_serial.expect",
        "./tests/boot_serial.qemu",
        "tests/boot_serial.0.frame",
        "tests/boot_serial.tests",
      ]),
    ).toEqual([
      "sh",
      "-c",
      "make test tests/test_serial.c && make boot TEST=serial",
    ]);
  });

  it("reads boot steps without treating shell separators inside paths as steps", () => {
    const command = bootRunnerCommand(
      MAKE,
      [
        "tests/host's && make boot TEST=unrelated && more/test_serial.c",
        "tests/boot_serial.c",
      ],
      true,
    );
    expect(bootTestFilesOfRun(command ?? [])).toEqual([
      "tests/boot_serial.c",
      "tests/boot_serial.expect",
      KERNEL_EXPECT,
    ]);
  });

  it("runs one boot test as make boot TEST=<name>", () => {
    expect(bootRunnerCommand(MAKE, ["tests/boot_serial.c"])).toEqual([
      "make",
      "boot",
      "TEST=serial",
    ]);
  });

  it("starts the boot steps with the runner's words before test", () => {
    const tests = ["tests/boot_x.c"];
    const plain = ["make", "boot", "TEST=x"];
    expect(bootRunnerCommand(nested, tests)).toEqual([
      "make",
      "-C",
      "k",
      "boot",
      "TEST=x",
    ]);
    expect(bootRunnerCommand(["make", "test", "V=1"], tests)).toEqual(plain);
    expect(bootRunnerCommand(["make", "check"], tests)).toEqual(plain);
    expect(bootRunnerCommand(["make"], tests)).toEqual(plain);
  });

  it("cuts the runner at its last word test, not at an earlier one", () => {
    const runner = ["make", "-C", "test", "test"];
    expect(bootRunnerCommand(runner, ["tests/boot_x.c"])).toEqual([
      "make",
      "-C",
      "test",
      "boot",
      "TEST=x",
    ]);
    expect(bootRunnerCommand(runner, [], true)).toEqual([
      "make",
      "-C",
      "test",
      "boot",
    ]);
  });

  it("chains host and boot tests of a runner with extra words", () => {
    const runner = ["make", "-C", "my dir", "test"];
    const tests = ["tests/test_fmt.c", "tests/boot_a.c", "tests/boot_b.c"];
    expect(bootRunnerCommand(runner, tests)).toEqual([
      "sh",
      "-c",
      "make -C 'my dir' test tests/test_fmt.c && make -C 'my dir' boot TEST=a && make -C 'my dir' boot TEST=b",
    ]);
  });

  it("quotes a host test path that the shell would split", () => {
    const tests = ["tests/it's/test_a.c", "tests/boot_a.c"];
    expect(bootRunnerCommand(MAKE, tests)).toEqual([
      "sh",
      "-c",
      "make test 'tests/it'\\''s/test_a.c' && make boot TEST=a",
    ]);
  });

  it("names each boot test once", () => {
    const tests = ["tests/boot_a.c", "tests/boot_a.c"];
    expect(bootRunnerCommand(MAKE, tests)).toEqual(["make", "boot", "TEST=a"]);
  });

  it("boots the real kernel alone with kernelMain and no test", () => {
    expect(bootRunnerCommand(MAKE, [], true)).toEqual(["make", "boot"]);
    expect(bootRunnerCommand(nested, [], true)).toEqual([
      "make",
      "-C",
      "k",
      "boot",
    ]);
  });

  it("boots the real kernel last, after host and boot tests", () => {
    expect(bootRunnerCommand(MAKE, ["tests/test_fmt.c"], true)).toEqual([
      "sh",
      "-c",
      "make test tests/test_fmt.c && make boot",
    ]);
    const tests = ["tests/test_fmt.c", "tests/boot_a.c"];
    expect(bootRunnerCommand(MAKE, tests, true)).toEqual([
      "sh",
      "-c",
      "make test tests/test_fmt.c && make boot TEST=a && make boot",
    ]);
  });

  it("is undefined without a boot test or kernelMain, and for other runners", () => {
    const boot = ["tests/boot_a.c"];
    expect(bootRunnerCommand(MAKE, ["tests/test_fmt.c"])).toBeUndefined();
    expect(bootRunnerCommand(MAKE, [])).toBeUndefined();
    expect(bootRunnerCommand(MAKE, ["pkg/tests/boot_x.c"])).toBeUndefined();
    expect(bootRunnerCommand(MAKE, ["tests/boot_my-uart.c"])).toBeUndefined();
    expect(bootRunnerCommand(["npm", "test"], boot, true)).toBeUndefined();
    expect(bootRunnerCommand([], boot, true)).toBeUndefined();
  });
});
