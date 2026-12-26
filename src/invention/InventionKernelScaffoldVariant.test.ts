import { describe, expect, it } from "vitest";

import {
  KERNEL_VARIANT,
  kernelVariantBlock,
  type KernelVariant,
} from "./InventionKernelScaffoldVariant.js";

/** A target no workspace has: every value differs from the 32-bit one. */
const MADE_UP: KernelVariant = {
  runner: "kernel64",
  arch: "x86_64",
  bits: "64-bit",
  summary: "a made-up target",
  cflags: "-m64 -mno-red-zone",
  ldflags: "-m elf_x86_64 -z max-page-size=0x1000",
  objcopy: "objcopy -O elf32-i386",
  notes: ["a made-up note"],
};

describe("kernel variant block", () => {
  it("gives the 32-bit workspace its five variables under the line that names the runner", () => {
    expect(kernelVariantBlock(KERNEL_VARIANT).split("\n")).toEqual([
      "",
      "# The target of this kernel workspace, set by ia invent --runner kernel.",
      "KARCH = i386",
      "KARCH_BITS = 32-bit",
      "KARCH_CFLAGS = -m32",
      "KARCH_LDFLAGS = -m elf_i386",
      "KOBJCOPY =",
      "",
    ]);
  });

  it("starts with one empty line and ends with one newline", () => {
    for (const variant of [KERNEL_VARIANT, MADE_UP]) {
      const block = kernelVariantBlock(variant);
      expect(block.startsWith("\n#")).toBe(true);
      expect(block.endsWith("\n")).toBe(true);
      expect(block.endsWith("\n\n")).toBe(false);
    }
  });

  it("puts the values of another variant on the same lines", () => {
    expect(kernelVariantBlock(MADE_UP).split("\n")).toEqual([
      "",
      "# The target of this kernel workspace, set by ia invent --runner kernel64.",
      "KARCH = x86_64",
      "KARCH_BITS = 64-bit",
      "KARCH_CFLAGS = -m64 -mno-red-zone",
      "KARCH_LDFLAGS = -m elf_x86_64 -z max-page-size=0x1000",
      "KOBJCOPY = objcopy -O elf32-i386",
      "",
    ]);
  });

  it("leaves nothing after the sign of an empty value, and no space after any value", () => {
    const blank = { ...MADE_UP, cflags: "  ", objcopy: "" };
    const lines = kernelVariantBlock(blank).split("\n");
    expect(lines).toContain("KARCH_CFLAGS =");
    expect(lines).toContain("KOBJCOPY =");
    const padded = { ...MADE_UP, ldflags: " -m elf_x86_64 ", objcopy: "cp  " };
    const trimmed = kernelVariantBlock(padded).split("\n");
    expect(trimmed).toContain("KARCH_LDFLAGS = -m elf_x86_64");
    expect(trimmed).toContain("KOBJCOPY = cp");
  });

  it("holds the five variables once each, and neither the summary nor a note", () => {
    const block = kernelVariantBlock(MADE_UP);
    const names = block
      .split("\n")
      .flatMap((line) => /^([A-Z_]+) =/u.exec(line)?.[1] ?? []);
    expect(names).toEqual([
      "KARCH",
      "KARCH_BITS",
      "KARCH_CFLAGS",
      "KARCH_LDFLAGS",
      "KOBJCOPY",
    ]);
    expect(block).not.toContain(MADE_UP.summary);
    expect(block).not.toContain("a made-up note");
    expect(block).not.toContain("${");
  });
});

describe("the 32-bit kernel variant", () => {
  it("selects i386 with -m32 and boots the image as it is linked", () => {
    expect(KERNEL_VARIANT).toMatchObject({
      runner: "kernel",
      arch: "i386",
      bits: "32-bit",
      summary: "freestanding i386, multiboot v1",
      cflags: "-m32",
      ldflags: "-m elf_i386",
      objcopy: "",
    });
  });

  it("notes the kmain signature, the multiboot magic and the missing 64-bit division", () => {
    const notes = KERNEL_VARIANT.notes.join("\n");
    expect(notes).toContain("kmain(unsigned int magic, unsigned int info)");
    expect(notes).toContain("the multiboot magic (0x2BADB002)");
    expect(notes).toContain("the address of the multiboot information");
    expect(notes).toContain("void kmain(void) also works.");
    expect(KERNEL_VARIANT.notes).toContain(
      "Do not divide 64-bit values: there is no libgcc.",
    );
    for (const note of KERNEL_VARIANT.notes)
      expect(note, note).not.toMatch(/[`\n]|\$\{/u);
  });
});
