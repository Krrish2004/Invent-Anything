import { describe, expect, it } from "vitest";

import { makeVariable } from "../../tests/fixtures/inventionKernelMakefileAwk.js";
import { BOOT_HARNESS_FILE } from "./InventionBootHarnessFile.js";
import { KERNEL_BUILD_RULES } from "./InventionKernelScaffoldBuild.js";
import { KERNEL_HARNESS_RULES } from "./InventionKernelScaffoldHarness.js";

const RULES = KERNEL_HARNESS_RULES;
const lines = RULES.split("\n");

describe("kernel harness rules text", () => {
  it("starts with one empty line, ends with one newline and holds no template placeholder", () => {
    expect(RULES.startsWith("\n")).toBe(true);
    expect(RULES.startsWith("\n\n")).toBe(false);
    expect(RULES.endsWith("\n")).toBe(true);
    expect(RULES.endsWith("\n\n")).toBe(false);
    expect(RULES).not.toContain("${");
  });

  it("names the boot harness file ia invent writes, and the comment above it", () => {
    expect(lines).toContain(
      "# .rea-boot.mk is written by ia invent: it sets REA_BOOT, the command of the boot harness on this machine.",
    );
    expect(lines).toContain(`-include ${BOOT_HARNESS_FILE}`);
  });

  it("keeps the REA_BOOT line at a line start, as the runner facts read it", () => {
    expect(lines).toContain("REA_BOOT ?=");
    expect(lines.filter((line) => line.startsWith("REA_BOOT ?="))).toEqual([
      "REA_BOOT ?=",
    ]);
  });

  it("reads DEBUG with the origin rule of TEST: a make argument only", () => {
    expect(makeVariable(RULES, "BOOT_DEBUG")).toBe(
      makeVariable(KERNEL_BUILD_RULES, "BOOT_TEST").replaceAll("TEST", "DEBUG"),
    );
  });

  it("lists the frame files of the boot test with a make wildcard on BOOT_NAME", () => {
    expect(makeVariable(RULES, "BOOT_FRAMES")).toBe(
      "$(wildcard tests/boot_$(BOOT_NAME).frame tests/boot_$(BOOT_NAME).*.frame)",
    );
  });
});
