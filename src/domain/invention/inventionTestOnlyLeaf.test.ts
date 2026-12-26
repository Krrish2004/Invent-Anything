import { describe, expect, it } from "vitest";
import {
  isLeafTestFile,
  plansOnlyTests,
  testOnlyLeafReason,
} from "./inventionTestOnlyLeaf.js";

const BOOT_PAIR = ["tests/boot_x.c", "tests/boot_x.expect"];

describe("isLeafTestFile", () => {
  it("puts tests and their boot inputs on the test side of a leaf", () => {
    for (const path of [
      "src/a.test.ts",
      "tests/test_fmt.c",
      "tests/boot_serial.c",
      "tests/boot_serial.expect",
      "tests/boot_kernel.expect",
      "tests/boot_serial.qemu",
      "tests/boot_serial.screen.frame",
      "tests/boot_serial.repeat",
      "tests/boot_kernel.sweep",
    ])
      expect(isLeafTestFile(path), path).toBe(true);
  });

  it("leaves sources, helpers and other expect files on the source side", () => {
    for (const path of [
      "arch/serial.c",
      "src/kmain.c",
      "tests/check.h",
      "pkg/tests/boot_x.expect",
      "tests/boot_my-uart.expect",
      "tests/golden/a.expect",
      "pkg/tests/boot_x.repeat",
    ])
      expect(isLeafTestFile(path), path).toBe(false);
  });
});

describe("plansOnlyTests", () => {
  it("is true for a leaf of only a boot test and its expect file", () => {
    expect(plansOnlyTests(BOOT_PAIR)).toBe(true);
    expect(plansOnlyTests(["tests/boot_x.expect"])).toBe(true);
    expect(plansOnlyTests(["src/a.test.ts", "tests/test_fmt.c"])).toBe(true);
  });

  it("is false once a source file is planned, and without files", () => {
    const kernel = ["src/kmain.c", "tests/boot_kernel.expect"];
    expect(plansOnlyTests(["arch/x.c", ...BOOT_PAIR])).toBe(false);
    expect(plansOnlyTests(kernel)).toBe(false);
    expect(plansOnlyTests([])).toBe(false);
    expect(plansOnlyTests(undefined)).toBe(false);
  });
});

describe("testOnlyLeafReason", () => {
  it("refuses a leaf that plans only boot test files, and names them", () => {
    const reason = testOnlyLeafReason(BOOT_PAIR, ["1.1"]);
    expect(reason).toContain(
      "Every planned file of this leaf is a test (tests/boot_x.c, tests/boot_x.expect)",
    );
    expect(reason).toContain("(node 1.1)");
  });

  it("names no node when the leaf has not exactly one dependency", () => {
    const none = testOnlyLeafReason(BOOT_PAIR, []);
    const two = testOnlyLeafReason(BOOT_PAIR, ["1.1", "1.2"]);
    expect(none).toContain("fold these tests into the leaf");
    expect(none).not.toContain("(node");
    expect(two).not.toContain("(node");
  });

  it("accepts a leaf that plans its source with the boot test files", () => {
    const planned = ["arch/x.c", ...BOOT_PAIR];
    expect(testOnlyLeafReason(planned, [])).toBeUndefined();
    expect(testOnlyLeafReason(undefined, [])).toBeUndefined();
  });
});
