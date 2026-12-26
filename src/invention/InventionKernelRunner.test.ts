import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { inferRunner } from "../domain/invention/inventionRunnerInference.js";
import { inventInputSchema } from "../domain/invention/inventionInventRequests.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  KERNEL_MARKER,
  RUNNER_FILES,
} from "../domain/invention/inventionRunnerFiles.js";
import {
  KERNEL_SCAFFOLD_FILES,
  kernelMakefile,
  kernelScaffoldFiles,
} from "./InventionKernelScaffold.js";
import { KERNEL_BOOT_RULES } from "./InventionKernelScaffoldBoot.js";
import { KERNEL_BUILD_RULES } from "./InventionKernelScaffoldBuild.js";
import { kernelMakefileHeader } from "./InventionKernelScaffoldHeader.js";
import {
  KERNEL_VARIANT,
  kernelVariantBlock,
  type KernelVariant,
} from "./InventionKernelScaffoldVariant.js";
import { readRunnerFacts } from "./InventionRunnerFacts.js";
import { scaffoldInventionRunner } from "./InventionRunnerScaffold.js";

const factsOf = async (workspace: string) => {
  const facts = await readRunnerFacts(workspace, "op");
  if (!facts.ok) throw new Error("facts");
  return facts.value;
};

/** The Makefile text of the kernel scaffold. */
const makefileText = (): string => {
  const found = KERNEL_SCAFFOLD_FILES.find(([path]) => path === "Makefile");
  if (found === undefined) throw new Error("no Makefile in the scaffold");
  return found[1];
};

describe("runner kernel", () => {
  it("lists every scaffolded kernel file among the runner files the unowned check leaves out", () => {
    for (const [path] of KERNEL_SCAFFOLD_FILES)
      expect(RUNNER_FILES.has(path)).toBe(true);
  });

  it("writes the same nine files in the same order", () => {
    expect(KERNEL_SCAFFOLD_FILES.map(([path]) => path)).toEqual([
      "Makefile",
      "arch/boot.S",
      "arch/linker.ld",
      "arch/io.h",
      "arch/qemu_exit.h",
      "arch/frame.h",
      "arch/mmio.h",
      "tests/check.h",
      ".gitignore",
    ]);
  });

  it("is accepted by the invent request", () => {
    const parsed = inventInputSchema.parse({
      workspace: "/w",
      name: "n",
      goal: "g",
      runner: "kernel",
    });
    expect(parsed.runner).toBe("kernel");
  });

  it("detects the kernel marker as a kernel workspace running make test", () => {
    const result = inferRunner({ files: ["Makefile", KERNEL_MARKER] });
    expect(result.test_runner?.command).toEqual(["make", "test"]);
    expect(result.reasons[0]).toContain("kernel workspace");
    expect(inferRunner({ files: ["Makefile"] }).reasons[0]).toBe(
      "Makefile found",
    );
  });

  it("scaffolds the arch files and a Makefile with test and boot targets", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-kernel-");
    expect((await scaffoldInventionRunner(workspace, "kernel", "op")).ok).toBe(
      true,
    );
    const makefile = await readFile(join(workspace, "Makefile"), "utf8");
    expect(makefile).toBe(makefileText());
    expect(makefile).toContain("\ntest:\n");
    expect(makefile).toContain("\nboot:\n");
    const boot = await readFile(join(workspace, "arch/boot.S"), "utf8");
    expect(boot).toContain("0x1BADB002");
    expect(boot).toContain("call kmain");
    expect(await readFile(join(workspace, "arch/linker.ld"), "utf8")).toContain(
      ". = 1M;",
    );
    expect(
      await readFile(join(workspace, "arch/qemu_exit.h"), "utf8"),
    ).toContain("outl(0xf4, code > 0x7e ? 0x7e : code)");
    expect(await readFile(join(workspace, "arch/io.h"), "utf8")).toContain(
      "outb",
    );
    expect(await readFile(join(workspace, "tests/check.h"), "utf8")).toContain(
      "#define CHECK(cond)",
    );
    expect(await readFile(join(workspace, ".gitignore"), "utf8")).toBe(
      "build/\n",
    );
    const facts = await factsOf(workspace);
    expect(facts.files).toContain(KERNEL_MARKER);
    expect(inferRunner(facts).test_runner?.command).toEqual(["make", "test"]);
  });

  it("leaves a C workspace Makefile out of kernel detection", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-c2-");
    await scaffoldInventionRunner(workspace, "c", "op");
    expect((await factsOf(workspace)).files).not.toContain(KERNEL_MARKER);
  });
});

describe("kernel Makefile text", () => {
  const makefile = makefileText();
  const lines = makefile.split("\n");
  const block = kernelVariantBlock(KERNEL_VARIANT);

  it("is the Makefile of the 32-bit variant, without a template placeholder", () => {
    expect(makefile).toBe(kernelMakefile(KERNEL_VARIANT));
    expect(makefile).not.toContain("${");
    expect(makefile.endsWith("\n")).toBe(true);
    expect(makefile.endsWith("\n\n")).toBe(false);
  });

  it("leaves src/kmain.c out of the host sources by replacing the whole SRCS line", () => {
    expect(lines).toContain(
      "SRCS := $(filter-out src/kmain.c,$(wildcard src/*.c))",
    );
    expect(lines).not.toContain("SRCS := $(wildcard src/*.c)");
  });

  it("defines parts before the host and kernel archives use them", () => {
    const definition = (name: string) =>
      lines.findIndex((line) => line.startsWith(`${name} :=`));
    expect(definition("PARTS")).toBeGreaterThan(-1);
    expect(definition("PART_SRCS")).toBeGreaterThan(definition("PARTS"));
    expect(definition("PART_BOOT")).toBeGreaterThan(definition("PART_SRCS"));
    expect(makefile).toContain("\tfor s in $(PART_SRCS); do");
    expect(makefile).toContain("\tfor s in $(PART_BOOT) $(PART_SRCS); do");
  });

  const TARGETS = ["test", "kcheck", "kernel", "boot", "boot-all", "qemu-args"];

  it("has every target and names each one on a .PHONY line", () => {
    const phony = lines
      .filter((line) => line.startsWith(".PHONY:"))
      .flatMap((line) => line.slice(".PHONY:".length).trim().split(/\s+/u));
    for (const target of TARGETS) {
      expect(lines, target).toContain(`${target}:`);
      expect(phony, target).toContain(target);
    }
  });

  it("starts every recipe line with a tab and continues all but the last", () => {
    for (const target of TARGETS) {
      const start = lines.indexOf(`${target}:`);
      const recipe = lines.slice(start + 1, lines.indexOf("", start));
      expect(recipe.length, target).toBeGreaterThan(0);
      for (const line of recipe)
        expect(line.startsWith("\t"), `${target}: ${line}`).toBe(true);
      const continued = recipe.filter((line) => line.endsWith(" \\"));
      expect(continued, target).toEqual(recipe.slice(0, -1));
    }
  });

  it("puts the variant block between the C part and the kernel rules", () => {
    const header = kernelMakefileHeader(KERNEL_VARIANT);
    expect(makefile.startsWith(`${header}CFLAGS = `)).toBe(true);
    const rules = `${block}${KERNEL_BUILD_RULES}${KERNEL_BOOT_RULES}`;
    expect(makefile.endsWith(`\ntests/%.c: ;\n${rules}`)).toBe(true);
    expect(makefile.split(block)).toHaveLength(2);
  });

  it("keeps test the default goal: the first rule of the file is the host test rule", () => {
    const first = lines.find((line) => /^[A-Za-z][\w-]*:(?!=)/u.test(line));
    expect(first).toBe("test:");
  });

  it("sets every variable of the variant block once and reads it in the kernel rules", () => {
    const rules = `${KERNEL_BUILD_RULES}${KERNEL_BOOT_RULES}`;
    for (const name of [
      "KARCH",
      "KARCH_BITS",
      "KARCH_CFLAGS",
      "KARCH_LDFLAGS",
      "KOBJCOPY",
    ]) {
      const set = lines.filter((line) => line.startsWith(`${name} =`));
      expect(set, name).toHaveLength(1);
      expect(rules, name).toContain(`$(${name})`);
    }
  });
});

describe("kernel scaffold of another variant", () => {
  const other: KernelVariant = {
    runner: "kernel64",
    arch: "x86_64",
    bits: "64-bit",
    summary: "a made-up target",
    cflags: "-m64",
    ldflags: "-m elf_x86_64",
    objcopy: "objcopy -O elf32-i386",
    notes: ["a made-up note"],
  };

  /** The Makefile of a variant after its header, cut at its variant block: the C part and the kernel rules. */
  const sharedParts = (variant: KernelVariant): string[] => {
    const header = kernelMakefileHeader(variant);
    const rest = kernelMakefile(variant).slice(header.length);
    return rest.split(kernelVariantBlock(variant));
  };

  it("changes only the header and the variant block of the Makefile", () => {
    expect(sharedParts(other)).toHaveLength(2);
    expect(sharedParts(other)).toEqual(sharedParts(KERNEL_VARIANT));
    const text = kernelMakefile(other);
    expect(text.startsWith(kernelMakefileHeader(other))).toBe(true);
    expect(text).toContain("--runner kernel64.\n");
    expect(text).toContain("\nKARCH = x86_64\n");
    expect(text).toContain("\nKOBJCOPY = objcopy -O elf32-i386\n\nKCFLAGS = ");
    expect(text).toContain("\n# a made-up note\n");
  });

  it("lists the Makefile, the given hardware files, check.h and .gitignore", () => {
    const files = kernelScaffoldFiles(other, [["arch/only.S", "body\n"]]);
    expect(files.map(([path]) => path)).toEqual([
      "Makefile",
      "arch/only.S",
      "tests/check.h",
      ".gitignore",
    ]);
    expect(files[0]?.[1]).toBe(kernelMakefile(other));
    expect(files[1]).toEqual(["arch/only.S", "body\n"]);
    expect(files[3]).toEqual([".gitignore", "build/\n"]);
  });
});
