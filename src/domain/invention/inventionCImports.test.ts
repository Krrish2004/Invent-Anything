import { describe, expect, it } from "vitest";
import { cCandidates, cSpecifiers } from "./inventionCImports.js";

describe("cSpecifiers", () => {
  it("lists quoted includes in order, deduplicated, without system headers", () => {
    const text =
      '#include "b.h"\n  # include "a/c.h"\n#include <stdio.h>\n#include "b.h"\n';
    expect(cSpecifiers(text)).toEqual(["b.h", "a/c.h"]);
  });
});

describe("cCandidates", () => {
  it("tries beside the file, then under src, then under arch, with the .c sibling of each header", () => {
    expect(cCandidates("a.c", "x.h")).toEqual([
      "x.h",
      "src/x.h",
      "arch/x.h",
      "x.c",
      "src/x.c",
      "arch/x.c",
    ]);
  });

  it("resolves from the directory of the including file", () => {
    expect(cCandidates("lib/a.c", "x.h")).toEqual([
      "lib/x.h",
      "src/x.h",
      "arch/x.h",
      "lib/x.c",
      "src/x.c",
      "arch/x.c",
    ]);
  });

  it("finds an arch header from src and from a boot test, as the kernel build's -Iarch does", () => {
    expect(cCandidates("src/kmain.c", "serial.h")).toEqual([
      "src/serial.h",
      "arch/serial.h",
      "src/serial.c",
      "arch/serial.c",
    ]);
    expect(cCandidates("tests/boot_irq.c", "serial.h")).toContain(
      "arch/serial.h",
    );
    expect(cCandidates("arch/idt.c", "io.h")).toEqual([
      "arch/io.h",
      "src/io.h",
      "arch/io.c",
      "src/io.c",
    ]);
  });

  it("climbs out of a directory with .. and keeps the climbed path", () => {
    expect(cCandidates("src/a.c", "../x.h")).toEqual(["x.h", "x.c"]);
  });

  it("refuses a path that climbs above the root", () => {
    expect(cCandidates("a.c", "../x.h")).toEqual(["x.h", "x.c"]);
    expect(cCandidates("a/b.c", "../../x.h")).toEqual([]);
  });

  it("drops the beside-file form of a specifier that names no file", () => {
    expect(cCandidates("a.c", "./")).toEqual(["src", "arch"]);
  });

  it("adds no sibling for a non-header include", () => {
    expect(cCandidates("a.c", "x.inc")).toEqual([
      "x.inc",
      "src/x.inc",
      "arch/x.inc",
    ]);
  });

  it("includes driver headers and their implementations when enabled", () => {
    expect(cCandidates("src/kmain.c", "uart.h", true)).toEqual([
      "src/uart.h",
      "arch/uart.h",
      "drivers/uart.h",
      "src/uart.c",
      "arch/uart.c",
      "drivers/uart.c",
    ]);
  });
});
