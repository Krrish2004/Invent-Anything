import { spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_BUILD_RULES } from "./InventionKernelScaffoldBuild.js";
import {
  KERNEL_VARIANT,
  kernelVariantBlock,
  type KernelVariant,
} from "./InventionKernelScaffoldVariant.js";

const RULES = KERNEL_BUILD_RULES;
const lines = RULES.split("\n");

/** The kernel compiler flags that follow the flags of the variant. */
const FLAGS =
  "-std=gnu11 -ffreestanding -fno-stack-protector -fno-pic -fno-asynchronous-unwind-tables -fcf-protection=none -fno-tree-loop-distribute-patterns -nostdlib -O2 -Wall -Wextra -Werror -Isrc -Iarch -Idrivers";

describe("kernel build rules text", () => {
  it("starts with one empty line, ends with one newline and holds no template placeholder", () => {
    expect(RULES.startsWith("\nKCFLAGS = ")).toBe(true);
    expect(RULES.endsWith('mv $$image "$(KERNEL)"\n')).toBe(true);
    expect(RULES).not.toContain("${");
  });

  it("takes the target from the variant block and puts drivers/ on the include path", () => {
    expect(lines).toContain(`KCFLAGS = $(KARCH_CFLAGS) ${FLAGS}`);
    expect(lines).toContain(
      "KLDFLAGS = $(KARCH_LDFLAGS) -T arch/linker.ld -z noexecstack",
    );
    for (const fixed of ["-m32", "i386", "32-bit", "x86_64", "64-bit"])
      expect(RULES, fixed).not.toContain(fixed);
  });

  it("builds arch/, drivers/ and src/ one by one into the library and links only what kmain needs", () => {
    expect(lines).toContain(
      "KLIB_SRCS := $(filter-out arch/boot.S,$(wildcard arch/*.S arch/*.c)) $(wildcard drivers/*.S drivers/*.c) $(filter-out src/kmain.c,$(wildcard src/*.c))",
    );
    expect(RULES).toContain("for s in arch/boot.S $(BOOT_MAIN); do");
    expect(RULES).toContain("-c $$s -o $$o 2>$$o.err || rm -f $$o;");
    expect(RULES).toContain("ar rcs $$kb/libkernel.a $$objs");
  });

  it("takes TEST only from the make arguments and keeps the name kernel for the real kernel", () => {
    expect(lines).toContain(
      "BOOT_TEST := $(strip $(if $(filter command file override,$(firstword $(origin TEST))),$(TEST)))",
    );
    expect(RULES).toContain(
      "\nifeq ($(BOOT_TEST),kernel)\n$(error TEST=kernel is reserved: plain make boot runs the real kernel)\nendif\n",
    );
    expect(RULES).not.toContain("-DKTEST");
  });

  it("runs the whole compiler in kcheck, before a host test, and names the target bits in its failure", () => {
    expect(RULES).toContain(
      "out=$$($(CC) $(KCFLAGS) -S -o /dev/null $$s 2>&1) || {",
    );
    expect(RULES).not.toContain("-fsyntax-only");
    expect(RULES).toContain(
      'echo "FAIL kcheck $$s: it does not compile for the kernel ($(KARCH_BITS), freestanding)" >&2; exit 1;',
    );
    expect(RULES).toContain(
      "\ntest: kcheck\nifeq ($(GOALS)$(findstring command line,$(origin TESTS)),)\ntest: boot-all\nendif\n",
    );
    expect(lines).toContain(".PHONY: kcheck kernel");
  });

  it("ends every failure with a FAIL line and bounds what comes before it", () => {
    for (const reason of [
      "missing $(BOOT_MAIN)",
      "$$s does not compile",
      "the kernel does not link",
      "the kernel image cannot be converted for QEMU",
    ])
      expect(RULES).toContain(`"FAIL boot $(BOOT_NAME): ${reason}" >&2`);
    expect(RULES).toContain("text=$$(head -c 1500);");
    for (const shown of ["$$kb/cc.err", "$$kb/ld.err", "$$kb/objcopy.out"])
      expect(RULES).toContain(`show_errors <${shown};`);
  });

  it("converts the linked image only when KOBJCOPY is not empty, after the link and before the move", () => {
    const asked = RULES.indexOf(
      'if [ -n "$(if $(strip $(KOBJCOPY)),yes)" ]; then',
    );
    const converted = RULES.indexOf(
      "$(KOBJCOPY) $$kb/kernel.elf $$image >$$kb/objcopy.out 2>&1 && test -s $$image || {",
    );
    expect(asked).toBeGreaterThan(RULES.indexOf("the kernel does not link"));
    expect(converted).toBeGreaterThan(asked);
    expect(RULES.indexOf('mv $$image "$(KERNEL)"')).toBeGreaterThan(converted);
    expect(RULES).toContain("\timage=$$kb/kernel.elf; \\\n");
    expect(RULES).toContain("\t\timage=$$kb/kernel.img; \\\n");
  });

  it("leaves the boot variables and the boot targets to the boot rules", () => {
    for (const name of ["BOOT_TIMEOUT", "QEMU", "BOOT_NAMES", "CHECK_ORDER"])
      expect(lines.filter((line) => line.startsWith(`${name} `))).toEqual([]);
    for (const target of ["boot:", "boot-all:", "qemu-args:"])
      expect(lines, target).not.toContain(target);
  });
});

/** Stands in for cc and ld: it notes its arguments and writes the file named after -o. */
const TOOL = [
  "printf '%s\\n' \"$*\" >>calls.log",
  "out=",
  "while [ $# -gt 1 ]; do",
  '  [ "$1" != -o ] || out=$2',
  "  shift",
  "done",
  'case "$out" in "" | /dev/null) ;; *) echo built >"$out" ;; esac',
  "",
].join("\n");
/** Stands in for a compiler or a converter that fails: a line on each stream, then status 1. */
const REFUSE = "echo 'stand-in: note'\necho 'stand-in: refused' >&2\nexit 1\n";
/** Stands in for objcopy: the converted file is the linked one and one more line. */
const CONVERT = 'cat "$1" >"$2"\necho converted >>"$2"\n';
const TOOLS = ["CC=sh ./tool.sh", "LD=sh ./tool.sh"];

const MAKE_PROBE =
  "make --version 2>/dev/null | grep -q 'GNU Make' && command -v ar";
/** True when GNU make and ar are on PATH: the recipes then need only sh and coreutils, no compiler. */
const haveMake =
  spawnSync("sh", ["-c", MAKE_PROBE], { stdio: "ignore" }).status === 0;

const make = (cwd: string, ...args: string[]) =>
  spawnSync("make", args, { cwd, encoding: "utf8" });

/** A folder whose Makefile is the variant block and the build rules alone, with the stand-in scripts and the given files, all empty. */
const workspaceOf = async (
  paths: readonly string[],
  variant: KernelVariant = KERNEL_VARIANT,
): Promise<string> => {
  const dir = await createTestTempDirectory("rea-kernel-build-");
  const files: readonly (readonly [string, string])[] = [
    ["Makefile", `${kernelVariantBlock(variant)}${KERNEL_BUILD_RULES}`],
    ["tool.sh", TOOL],
    ["refuse.sh", REFUSE],
    ["convert.sh", CONVERT],
    ...paths.map((path) => [path, ""] as const),
  ];
  for (const [path, body] of files) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  }
  return dir;
};

const CONVERSION_FAILURE = "the kernel image cannot be converted for QEMU\n";

describe.skipIf(!haveMake)(
  "kernel build rules run by make with stand-in tools (skipped without GNU make and ar on PATH)",
  () => {
    it("compiles the entry, kmain and each arch/, drivers/ and src/ source, links them and leaves only the image", async () => {
      const dir = await workspaceOf([
        "src/kmain.c",
        "src/util.c",
        "arch/boot.S",
        "arch/pic.c",
        "drivers/stub.S",
        "drivers/echo.c",
        "drivers/echo.h",
      ]);
      const built = make(dir, "kernel", ...TOOLS);
      expect(built.status, built.stderr).toBe(0);
      expect(await readdir(join(dir, "build"))).toEqual(["kernel.elf"]);
      const log = await readFile(join(dir, "calls.log"), "utf8");
      const calls = log.trimEnd().split("\n");
      const sources = calls.flatMap(
        (call) => / -c (\S+) -o /u.exec(call)?.[1] ?? [],
      );
      expect(sources).toEqual([
        "arch/boot.S",
        "src/kmain.c",
        "arch/pic.c",
        "drivers/stub.S",
        "drivers/echo.c",
        "src/util.c",
      ]);
      const first = `-m32 ${FLAGS} -c arch/boot.S -o build/kernel.`;
      expect(calls[0]?.startsWith(first), calls[0]).toBe(true);
      expect(calls.at(-1)).toMatch(
        /^-m elf_i386 -T arch\/linker\.ld -z noexecstack -o (build\/kernel\.\w+)\/kernel\.elf \1\/boot\.S\.o \1\/kmain\.c\.o \1\/libkernel\.a$/u,
      );
    });

    it("moves the converted image in place of the linked one when KOBJCOPY is set, and prints nothing", async () => {
      const dir = await workspaceOf(["src/kmain.c"]);
      const plain = make(dir, "kernel", ...TOOLS);
      expect(plain.stdout + plain.stderr).toBe("");
      const linked = await readFile(join(dir, "build/kernel.elf"), "utf8");
      expect(linked).toBe("built\n");
      const converting = ["KOBJCOPY=sh ./convert.sh", "KERNEL=out/k.elf"];
      const done = make(dir, "kernel", ...TOOLS, ...converting);
      expect(done.stdout + done.stderr).toBe("");
      const image = await readFile(join(dir, "out/k.elf"), "utf8");
      expect(image).toBe("built\nconverted\n");
      expect(await readdir(join(dir, "build"))).toEqual(["kernel.elf"]);
    });

    it("shows what a failing converter printed, then its FAIL line, and writes no image", async () => {
      const dir = await workspaceOf(["src/kmain.c", "tests/boot_smoke.c"]);
      const failed = make(dir, "kernel", ...TOOLS, "KOBJCOPY=sh ./refuse.sh");
      expect(failed.status).not.toBe(0);
      expect(failed.stderr).toContain(
        `stand-in: note\nstand-in: refused\nFAIL boot kernel: ${CONVERSION_FAILURE}`,
      );
      const writesNothing = ["TEST=smoke", "KOBJCOPY=true"];
      const empty = make(dir, "kernel", ...TOOLS, ...writesNothing);
      expect(empty.status).not.toBe(0);
      expect(empty.stderr).toContain(`FAIL boot smoke: ${CONVERSION_FAILURE}`);
      expect(empty.stderr.startsWith("FAIL boot smoke: ")).toBe(true);
      expect(await readdir(join(dir, "build"))).toEqual([]);
    });

    it("runs the whole compiler in kcheck on the source of each named host test that has one", async () => {
      const dir = await workspaceOf([
        "src/x.c",
        "src/other.c",
        "tests/test_x.c",
        "tests/test_gone.c",
      ]);
      const named = "TESTS=tests/test_x.c tests/test_gone.c";
      const checked = make(dir, "kcheck", named, ...TOOLS);
      expect(checked.stdout + checked.stderr).toBe("");
      expect(checked.status).toBe(0);
      const log = await readFile(join(dir, "calls.log"), "utf8");
      expect(log).toBe(`-m32 ${FLAGS} -S -o /dev/null src/x.c\n`);
    });

    it("shows the compiler output, then the FAIL kcheck line with the bits of the variant", async () => {
      const wide: KernelVariant = { ...KERNEL_VARIANT, bits: "64-bit" };
      const dir = await workspaceOf(["src/x.c", "tests/test_x.c"], wide);
      const refusing = "CC=sh ./refuse.sh";
      const failed = make(dir, "kcheck", "TESTS=tests/test_x.c", refusing);
      expect(failed.status).not.toBe(0);
      expect(failed.stdout).toBe("");
      expect(failed.stderr).toContain(
        "stand-in: note\nstand-in: refused\nFAIL kcheck src/x.c: it does not compile for the kernel (64-bit, freestanding)\n",
      );
    });

    it("refuses TEST=kernel with the reserved-name error before any recipe runs", async () => {
      const dir = await workspaceOf(["src/kmain.c"]);
      const refused = make(dir, "kcheck", "TEST=kernel");
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain("TEST=kernel is reserved");
    });
  },
);
