import { describe, expect, it } from "vitest";
import {
  bootExpectPath,
  bootRunnerCommand,
} from "./inventionBootTestCommand.js";
import { colocatedTestPath } from "./inventionColocatedTestPath.js";
import { generateMutants } from "./inventionMutants.js";
import { planBrief } from "./inventionPlanBrief.js";
import { inventionStatuses } from "./inventionStatus.js";
import {
  discoverTests,
  isTestFile,
  runnerCommand,
} from "./inventionTestDiscovery.js";
import { startInvention } from "./inventionUnderstanding.js";

const MAKE = { command: ["make", "test"] };

describe("kernel boot test discovery", () => {
  it("counts tests/boot_*.c as a test file and leaves the expect file out", () => {
    expect(isTestFile("tests/boot_serial.c")).toBe(true);
    expect(isTestFile("tests/boot_serial.expect")).toBe(false);
    expect(isTestFile("arch/serial.c")).toBe(false);
    expect(isTestFile("tests/test_fmt.c")).toBe(true);
  });

  it("finds the boot test of an arch .c or .S leaf, and the host test of a src leaf", () => {
    const tests = [
      "tests/boot_serial.c",
      "tests/boot_idt.c",
      "tests/test_fmt.c",
    ];
    const none = new Map<string, string[]>();
    expect(discoverTests(["arch/serial.c"], tests, none)).toEqual([
      "tests/boot_serial.c",
    ]);
    expect(discoverTests(["arch/idt.S", "arch/idt.c"], tests, none)).toEqual([
      "tests/boot_idt.c",
    ]);
    expect(discoverTests(["src/fmt.c"], tests, none)).toEqual([
      "tests/test_fmt.c",
    ]);
    expect(discoverTests(["src/serial.c"], tests, none)).toEqual([]);
  });

  it("maps arch files and src/kmain.c to their colocated boot test paths", () => {
    expect(colocatedTestPath("arch/serial.c")).toBe("tests/boot_serial.c");
    expect(colocatedTestPath("arch/idt_stubs.S")).toBe(
      "tests/boot_idt_stubs.c",
    );
    expect(colocatedTestPath("src/kmain.c")).toBe("tests/boot_kernel.expect");
    expect(colocatedTestPath("src/fmt.c")).toBe("tests/test_fmt.c");
    expect(bootExpectPath("tests/boot_serial.c")).toBe(
      "tests/boot_serial.expect",
    );
    expect(bootExpectPath("tests/test_fmt.c")).toBeUndefined();
  });
});

describe("boot test command", () => {
  it("runs a boot test as make boot TEST=<name>", () => {
    expect(runnerCommand(MAKE, ["tests/boot_serial.c"])).toEqual([
      "make",
      "boot",
      "TEST=serial",
    ]);
  });

  it("keeps host tests as make test goals", () => {
    expect(runnerCommand(MAKE, ["tests/test_fmt.c"])).toEqual([
      "make",
      "test",
      "tests/test_fmt.c",
    ]);
  });

  it("chains host and boot tests, stopping at the first failure", () => {
    expect(
      runnerCommand(MAKE, [
        "tests/test_fmt.c",
        "tests/boot_a.c",
        "tests/boot_b.c",
      ]),
    ).toEqual([
      "sh",
      "-c",
      "make test tests/test_fmt.c && make boot TEST=a && make boot TEST=b",
    ]);
  });

  it("leaves other runners alone", () => {
    expect(
      bootRunnerCommand(["npm", "test"], ["tests/boot_a.c"]),
    ).toBeUndefined();
  });
});

describe("mutation skips for kernel code", () => {
  it("never mutates assembly files", () => {
    const text = "cmp $1, %eax\nje 1f\n";
    expect(generateMutants("if (a == b) return 1;\n", 10, "arch/x.S")).toEqual(
      [],
    );
    expect(generateMutants(text, 10, "arch/x.s")).toEqual([]);
  });

  it("skips inline asm, volatile accesses and port helpers in C but mutates plain lines", () => {
    const text = [
      'static void halt(void) { if (a == b) __asm__ volatile("hlt"); }',
      "void f(void) {",
      '  asm volatile("outb %0, %1"',
      '    : : "a"(v), "Nd"(port)',
      "    );",
      "  if (x == 2) y = 1;",
      "  *(volatile unsigned *)0xb8000 = (a == b);",
      "  outb(0x3f8, a == b);",
      "  unsigned c = inb(0x60) == 1;",
      "  if (p == q) return 1;",
      "}",
    ].join("\n");
    const lines = new Set(
      generateMutants(text, 100, "arch/serial.c").map((m) => m.line),
    );
    expect([...lines].sort((a, b) => a - b)).toEqual([6, 10]);
  });

  it("applies the C hardware skips to C only", () => {
    const text =
      "if (volatile_flag == 1) x = outb(1);\nconst a = volatile == 1;\n";
    expect(generateMutants(text, 10, "x.ts").length).toBeGreaterThan(0);
  });
});

describe("planner brief for kernels", () => {
  const ledger = startInvention("Kernel", "boot a kernel");
  const brief = (kernel: boolean, runner = ["make", "test"]) =>
    planBrief(ledger, inventionStatuses(ledger), "1", { runner, kernel });

  it("carries the kernel conventions only for a kernel workspace", () => {
    const text = brief(true);
    expect(text).toContain("## Kernel conventions");
    expect(text).toContain("tests/boot_<name>.expect");
    expect(text).toContain("qemu_exit(0)");
    expect(text).toContain('["make","boot","TEST=x"]');
    expect(brief(false)).not.toContain("Kernel conventions");
    expect(brief(true, ["npm", "test"])).not.toContain("Kernel conventions");
  });

  it("puts the kernel conventions after the C conventions and before the rules", () => {
    const text = brief(true);
    const at = text.indexOf("## Kernel conventions");
    expect(text.indexOf("This is a C workspace")).toBeLessThan(at);
    expect(text.indexOf("This is a C workspace")).toBeGreaterThan(0);
    expect(at).toBeLessThan(text.indexOf("## Rules"));
    expect(text.split("## Kernel conventions")).toHaveLength(2);
  });

  it("says who owns the real kernel, what each leaf lists and runs, and what is reserved", () => {
    const text = brief(true);
    for (const phrase of [
      "owns `src/kmain.c` and `tests/boot_kernel.expect`",
      'Its test_command is `["make","boot"]`.',
      'The root split has integration "tests" and the test_command `["make","test"]`',
      "list `tests/boot_<name>.c` and `tests/boot_<name>.expect` in the files of the leaf",
      '`["make","test","TESTS=tests/test_x.c"]`',
      "`arch/io.h` (`outb inb outw inw outl inl`)",
      "`arch/qemu_exit.h` (`qemu_exit`)",
      "never `kernel`, which is reserved for the real kernel",
      "is linked into every kernel as a library",
      "a boot test defines only `kmain` and static helpers",
    ])
      expect(text).toContain(phrase);
  });
});
