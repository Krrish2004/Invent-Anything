import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "vitest";

import { scaffoldInventionRunner } from "../../src/invention/InventionRunnerScaffold.js";
import { createTestTempDirectory } from "./temporaryDirectory.js";

/**
 * Looks for every program the 64-bit kernel Makefile calls by name, then compiles a one-line
 * program from stdin as freestanding 64-bit code: a gcc without -m64 or without
 * -mgeneral-regs-only must skip the tests, not fail them.
 */
const TOOL_PROBE = [
  "for tool in cc ld ar make timeout awk objcopy qemu-system-x86_64; do",
  '  command -v "$tool" >/dev/null 2>&1 || exit 1',
  "done",
  "cc -m64 -ffreestanding -mno-red-zone -mgeneral-regs-only -fsyntax-only -x c - >/dev/null 2>&1",
].join("\n");

/** True when `make boot` can run here for the 64-bit workspace: the tools are on PATH and cc compiles for the kernel. */
export const haveKernel64Tools =
  spawnSync("sh", ["-c", TOOL_PROBE], {
    input: "int probe;\n",
    stdio: ["pipe", "ignore", "ignore"],
  }).status === 0;

/** A scaffolded 64-bit kernel workspace with `main` as src/kmain.c and the real kernel's expect file. */
export const kernel64Workspace = async (
  main: string,
  expectText = "kernel ok\n",
): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-kernel64-ws-");
  const written = await scaffoldInventionRunner(workspace, "kernel64", "op");
  expect(written.ok).toBe(true);
  await mkdir(join(workspace, "src"), { recursive: true });
  await writeFile(join(workspace, "src/kmain.c"), main);
  await writeFile(join(workspace, "tests/boot_kernel.expect"), expectText);
  return workspace;
};
