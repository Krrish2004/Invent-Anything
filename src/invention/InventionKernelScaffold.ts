import { C_MAKEFILE, CHECK_H } from "./InventionCScaffold.js";
import { KERNEL_ARCH_FILES } from "./InventionKernelScaffoldArch.js";
import { KERNEL_BOOT_RULES } from "./InventionKernelScaffoldBoot.js";
import { KERNEL_BUILD_RULES } from "./InventionKernelScaffoldBuild.js";
import { kernelMakefileHeader } from "./InventionKernelScaffoldHeader.js";
import {
  KERNEL_VARIANT,
  kernelVariantBlock,
  type KernelVariant,
} from "./InventionKernelScaffoldVariant.js";

/**
 * The kernel workspace Makefile is the C one with two changes. Its host tests leave src/kmain.c out
 * (it needs arch/ headers) and never link arch/ or drivers/. The kernel rules are added after it, in
 * parts: the variant block (the five make variables in which the 32-bit and the 64-bit workspace
 * differ), the build rules (kcheck, kernel) and the boot rules (boot, boot-all, qemu-args). A plain
 * `make test` runs kcheck and every boot test before the host tests. The comment at the top of the
 * written file is the contract a builder reads. Everything but the header and the variant block is
 * the same text for every variant.
 */
export const kernelMakefile = (variant: KernelVariant): string =>
  [
    kernelMakefileHeader(variant),
    C_MAKEFILE.replace(
      "SRCS := $(wildcard src/*.c)",
      "SRCS := $(filter-out src/kmain.c,$(wildcard src/*.c))",
    ),
    kernelVariantBlock(variant),
    KERNEL_BUILD_RULES,
    KERNEL_BOOT_RULES,
  ].join("");

/** Relative path and body of each file of a kernel workspace: the Makefile of the variant, the hardware files, check.h and .gitignore. */
export const kernelScaffoldFiles = (
  variant: KernelVariant,
  archFiles: readonly (readonly [string, string])[],
): readonly (readonly [string, string])[] => [
  ["Makefile", kernelMakefile(variant)],
  ...archFiles,
  ["tests/check.h", CHECK_H],
  [".gitignore", "build/\n"],
];

/** Relative path and body of each file written for a kernel workspace (32-bit). */
export const KERNEL_SCAFFOLD_FILES: readonly (readonly [string, string])[] =
  kernelScaffoldFiles(KERNEL_VARIANT, KERNEL_ARCH_FILES);
