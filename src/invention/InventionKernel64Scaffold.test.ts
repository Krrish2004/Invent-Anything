import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { checkMultibootImage } from "../domain/invention/inventionMultibootCheck.js";
import { inventInputSchema } from "../domain/invention/inventionInventRequests.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_SCAFFOLD_FILES } from "./InventionKernelScaffold.js";
import {
  KERNEL64_SCAFFOLD_FILES,
  KERNEL64_VARIANT,
} from "./InventionKernel64Scaffold.js";
import { scaffoldInventionRunner } from "./InventionRunnerScaffold.js";
import {
  KERNEL_VARIANT,
  kernelVariantBlock,
} from "./InventionKernelScaffoldVariant.js";

const makefileOf = (files: readonly (readonly [string, string])[]): string => {
  const found = files.find(([path]) => path === "Makefile");
  if (found === undefined) throw new Error("no Makefile in the scaffold");
  return found[1];
};

/** The Makefile text from the line after its variant block to the end. */
const afterBlock = (text: string, block: string): string => {
  const at = text.indexOf(block);
  if (at === -1) throw new Error("no variant block in the Makefile");
  return text.slice(at + block.length);
};

describe("the 64-bit kernel scaffold", () => {
  const text64 = makefileOf(KERNEL64_SCAFFOLD_FILES);
  const text32 = makefileOf(KERNEL_SCAFFOLD_FILES);

  it("accepts kernel64 in the invent request", () => {
    const input = inventInputSchema.parse({
      workspace: "/w",
      name: "kernel",
      goal: "Boot in long mode",
      runner: "kernel64",
    });
    expect(input.runner).toBe("kernel64");
  });

  it("differs from the 32-bit Makefile only in the header and the variant block", () => {
    expect(afterBlock(text64, kernelVariantBlock(KERNEL64_VARIANT))).toBe(
      afterBlock(text32, kernelVariantBlock(KERNEL_VARIANT)),
    );
  });

  it("sets the five variables of the 64-bit target", () => {
    expect(kernelVariantBlock(KERNEL64_VARIANT).split("\n")).toEqual([
      "",
      "# The target of this kernel workspace, set by ia invent --runner kernel64.",
      "KARCH = x86_64",
      "KARCH_BITS = 64-bit",
      "KARCH_CFLAGS = -m64 -mno-red-zone -mgeneral-regs-only",
      "KARCH_LDFLAGS = -m elf_x86_64 -z max-page-size=0x1000",
      "KOBJCOPY = objcopy -O elf32-i386",
      "",
    ]);
  });

  it("is the 64-bit variant of the design, with the words of its header", () => {
    expect(KERNEL64_VARIANT).toMatchObject({
      runner: "kernel64",
      arch: "x86_64",
      bits: "64-bit",
      summary: "freestanding x86_64 in long mode, multiboot v1",
      cflags: "-m64 -mno-red-zone -mgeneral-regs-only",
      ldflags: "-m elf_x86_64 -z max-page-size=0x1000",
      objcopy: "objcopy -O elf32-i386",
    });
    expect(text64).toContain(
      "# Kernel workspace (freestanding x86_64 in long mode, multiboot v1, run under QEMU). Written by ia invent --runner kernel64.",
    );
    expect(text64).toContain(
      "# It needs only make, cc (gcc), ld, ar, awk, coreutils, objcopy and qemu-system-x86_64.",
    );
  });

  it("notes the entry, the one-to-one map, the registers and the converted image", () => {
    const notes = KERNEL64_VARIANT.notes.join("\n");
    expect(notes).toContain("kmain(unsigned int magic, unsigned int info)");
    expect(notes).toContain("uintptr_t");
    expect(notes).toContain("first GiB");
    expect(notes).toContain("objdump -d -M x86-64");
    expect(notes).toContain("status 251");
    expect(notes).toContain("boot: no long mode");
    for (const note of KERNEL64_VARIANT.notes)
      expect(note, note).not.toMatch(/[`\n]|\$\{/u);
  });

  it("lists the same paths in the same order as the 32-bit scaffold", () => {
    expect(KERNEL64_SCAFFOLD_FILES.map(([path]) => path)).toEqual(
      KERNEL_SCAFFOLD_FILES.map(([path]) => path),
    );
  });

  it("changes the Makefile and arch/boot.S and keeps every other file of the 32-bit scaffold", () => {
    const bodyOf = (
      files: readonly (readonly [string, string])[],
      path: string,
    ): string | undefined => files.find(([name]) => name === path)?.[1];
    const boot = bodyOf(KERNEL64_SCAFFOLD_FILES, "arch/boot.S");
    expect(boot).toContain(".code64");
    expect(boot).not.toBe(bodyOf(KERNEL_SCAFFOLD_FILES, "arch/boot.S"));
    for (const [path, body] of KERNEL64_SCAFFOLD_FILES) {
      if (path !== "Makefile" && path !== "arch/boot.S")
        expect(body, path).toBe(bodyOf(KERNEL_SCAFFOLD_FILES, path));
    }
  });
});

const TOOL_PROBE = [
  "for tool in make cc ld ar objcopy; do",
  '  command -v "$tool" >/dev/null 2>&1 || exit 1',
  "done",
  "cc -m64 -mno-red-zone -mgeneral-regs-only -ffreestanding -fsyntax-only -x c - >/dev/null 2>&1",
].join("\n");

/** True when `make kernel` can run here: the tools are on PATH and cc compiles for the 64-bit kernel. */
const haveKernel64Tools =
  spawnSync("sh", ["-c", TOOL_PROBE], {
    input: "int probe;\n",
    stdio: ["pipe", "ignore", "ignore"],
  }).status === 0;

/** Run make in a workspace; stdout and stderr come back as text. */
const make = (cwd: string, ...args: string[]) =>
  spawnSync("make", args, { cwd, encoding: "utf8" });

/** A kmain that never returns: this test builds the image and never boots it. */
const KMAIN_FOREVER = "void kmain(void) {\n  for (;;) {\n  }\n}\n";

/** A source the 64-bit kernel compiler refuses: a function that returns a double. */
const DOUBLE_C = "double x_value(void) {\n  return 1.5;\n}\n";

const TEST_X_C = `#include "check.h"
double x_value(void);
int main(void) {
  CHECK(x_value() > 1.0);
  return 0;
}
`;

describe.skipIf(!haveKernel64Tools)(
  "64-bit kernel workspace (skipped without make, cc -m64 -mno-red-zone -mgeneral-regs-only, ld, ar and objcopy on PATH)",
  () => {
    it("builds an image whose multiboot header QEMU accepts", async () => {
      const workspace = await createTestTempDirectory("rea-kernel64-ws-");
      expect(
        (await scaffoldInventionRunner(workspace, "kernel64", "op")).ok,
      ).toBe(true);
      await mkdir(join(workspace, "src"), { recursive: true });
      await writeFile(join(workspace, "src/kmain.c"), KMAIN_FOREVER);
      const built = make(workspace, "kernel");
      expect(built.status, built.stderr).toBe(0);
      const image = await readFile(join(workspace, "build/kernel.elf"));
      const header = checkMultibootImage(image.subarray(0, 8192));
      if (!header.ok) throw header.error;
      expect(header.value.flags).toBe(3);
    }, 60_000);

    it("fails kcheck for a source that returns a double", async () => {
      const workspace = await createTestTempDirectory("rea-kernel64-ws-");
      expect(
        (await scaffoldInventionRunner(workspace, "kernel64", "op")).ok,
      ).toBe(true);
      await mkdir(join(workspace, "src"), { recursive: true });
      await writeFile(join(workspace, "src/x.c"), DOUBLE_C);
      await writeFile(join(workspace, "tests/test_x.c"), TEST_X_C);
      const tested = make(workspace, "test", "TESTS=tests/test_x.c");
      expect(tested.status).not.toBe(0);
      expect(tested.stderr).toContain(
        "\nFAIL kcheck src/x.c: it does not compile for the kernel (64-bit, freestanding)\n",
      );
    }, 60_000);
  },
);
