import { describe, expect, it } from "vitest";
import {
  colocatedTestFile,
  colocatedTestPath,
  suggestedTestPath,
} from "./inventionColocatedTestPath.js";

describe("colocatedTestPath", () => {
  it("finds boot tests for root drivers and host tools", () => {
    expect(colocatedTestPath("drivers/gpu.c")).toBe("tests/boot_gpu.c");
    expect(colocatedTestPath("tools/gpu.c")).toBe("tests/boot_gpu.c");
    expect(colocatedTestPath("drivers/kernel.c")).toBeNull();
    expect(colocatedTestPath("tools/gpu.h")).toBeNull();
    expect(colocatedTestFile("tools/kernel.c")).toBeNull();
  });
  it("places the test beside the file in the repo's naming", () => {
    expect(colocatedTestPath("src/a/x.ts")).toBe("src/a/x.test.ts");
    expect(colocatedTestPath("x.tsx")).toBe("x.test.tsx");
    expect(colocatedTestPath("lib/y.mjs")).toBe("lib/y.test.mjs");
    expect(colocatedTestPath("p/z.py")).toBe("p/test_z.py");
    expect(colocatedTestPath("p/w.go")).toBe("p/w_test.go");
  });
  it("has no path for tests and unknown types", () => {
    expect(colocatedTestPath("a.test.ts")).toBeNull();
    expect(colocatedTestPath("test_a.py")).toBeNull();
    expect(colocatedTestPath("a_test.go")).toBeNull();
    expect(colocatedTestPath("a.rs")).toBeNull();
  });
  it("maps every source kind of the root arch folder to its boot test", () => {
    expect(colocatedTestPath("arch/serial.c")).toBe("tests/boot_serial.c");
    expect(colocatedTestPath("arch/idt.S")).toBe("tests/boot_idt.c");
    expect(colocatedTestPath("arch/x.s")).toBe("tests/boot_x.c");
    expect(colocatedTestPath("arch/x.h")).toBe("tests/boot_x.c");
  });
  it("has no boot test for the reserved stem, bad names and other folders", () => {
    expect(colocatedTestPath("arch/kernel.c")).toBeNull();
    expect(colocatedTestPath("arch/my-uart.c")).toBeNull();
    expect(colocatedTestPath("arch/linker.ld")).toBeNull();
    expect(colocatedTestPath("arch/sub/x.c")).toBeNull();
    expect(colocatedTestPath("myarch/x.c")).toBeNull();
    expect(colocatedTestPath("pkg/arch/x.c")).toBeNull();
    expect(colocatedTestPath("tests/boot_x.c")).toBeNull();
  });
  it("maps only the root src/kmain.c to the kernel's expect file", () => {
    expect(colocatedTestPath("src/kmain.c")).toBe("tests/boot_kernel.expect");
    expect(colocatedTestPath("p/src/kmain.c")).toBe("p/tests/test_kmain.c");
    expect(colocatedTestPath("src/kmain.h")).toBe("tests/test_kmain.c");
  });
  it("keeps C tests in tests/ beside a folder named exactly src", () => {
    expect(colocatedTestPath("src/fmt.c")).toBe("tests/test_fmt.c");
    expect(colocatedTestPath("lib/src/fmt.h")).toBe("lib/tests/test_fmt.c");
    expect(colocatedTestPath("libsrc/x.c")).toBeNull();
    expect(colocatedTestPath("lib/mysrc/x.c")).toBeNull();
    expect(colocatedTestPath("x.c")).toBeNull();
  });
});

describe("colocatedTestFile", () => {
  it("is the colocated path when that is a test file", () => {
    expect(colocatedTestFile("src/a.ts")).toBe("src/a.test.ts");
    expect(colocatedTestFile("p/z.py")).toBe("p/test_z.py");
    expect(colocatedTestFile("src/fmt.c")).toBe("tests/test_fmt.c");
    expect(colocatedTestFile("arch/serial.c")).toBe("tests/boot_serial.c");
  });
  it("is null for an expect path and for a file without a convention", () => {
    expect(colocatedTestFile("src/kmain.c")).toBeNull();
    expect(colocatedTestFile("arch/kernel.c")).toBeNull();
    expect(colocatedTestFile("a.rs")).toBeNull();
    expect(colocatedTestFile("a.test.ts")).toBeNull();
  });
});

describe("suggestedTestPath", () => {
  const none = { recorded: [], workspace: [] };
  const inTests = (recorded: string) => ({
    recorded: [recorded],
    workspace: ["tests/test_other.c", "tests/boot_other.c"],
  });
  it("is colocated when nothing is known", () => {
    expect(suggestedTestPath("src/a.ts", none)).toBe("src/a.test.ts");
  });
  it("follows a recorded test elsewhere", () => {
    expect(
      suggestedTestPath("src/cli/a.ts", {
        recorded: ["tests/cli/b.test.ts"],
        workspace: [],
      }),
    ).toBe("tests/cli/a.test.ts");
  });
  it("has no path for tests", () => {
    expect(suggestedTestPath("a.test.ts", none)).toBeNull();
  });
  it("keeps the C test path when the recorded tests sit in tests/", () => {
    const known = inTests("tests/test_fmt.c");
    expect(suggestedTestPath("src/fmt.c", known)).toBe("tests/test_fmt.c");
    expect(suggestedTestPath("src/fmt.h", known)).toBe("tests/test_fmt.c");
    expect(suggestedTestPath("src/fmt.c", none)).toBe("tests/test_fmt.c");
  });
  it("keeps the boot test path of arch sources", () => {
    const known = inTests("tests/boot_serial.c");
    const serial = suggestedTestPath("arch/serial.c", known);
    expect(serial).toBe("tests/boot_serial.c");
    expect(suggestedTestPath("arch/idt.S", known)).toBe("tests/boot_idt.c");
    expect(suggestedTestPath("arch/idt.S", none)).toBe("tests/boot_idt.c");
    expect(suggestedTestPath("arch/kernel.c", known)).toBeNull();
  });
  it("keeps the kernel's expect file for src/kmain.c", () => {
    const known = inTests("tests/boot_kernel.expect");
    expect(suggestedTestPath("src/kmain.c", known)).toBe(
      "tests/boot_kernel.expect",
    );
  });
});
