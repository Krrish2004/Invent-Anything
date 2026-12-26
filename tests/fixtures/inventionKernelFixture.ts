import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expect } from "vitest";

import { scaffoldInventionRunner } from "../../src/invention/InventionRunnerScaffold.js";
import { runArgs } from "./inventionV18Cli.js";
import { createTestTempDirectory } from "./temporaryDirectory.js";

/**
 * Looks for every program the kernel Makefile calls by name, then compiles a one-line program from
 * stdin as freestanding 32-bit code: a gcc without -m32 must skip the tests, not fail them.
 */
const TOOL_PROBE = [
  "for tool in cc ld ar make timeout awk qemu-system-i386; do",
  '  command -v "$tool" >/dev/null 2>&1 || exit 1',
  "done",
  "cc -m32 -ffreestanding -fsyntax-only -x c - >/dev/null 2>&1",
].join("\n");

/** True when `make boot` can run here: the tools are on PATH and cc compiles for the kernel. */
export const haveKernelTools =
  spawnSync("sh", ["-c", TOOL_PROBE], {
    input: "int probe;\n",
    stdio: ["pipe", "ignore", "ignore"],
  }).status === 0;

/** Serial init and output over COM1, shared by the fixture kernels; it also brings in qemu_exit. */
export const COM1_SOURCE = `#include "qemu_exit.h"
static void serial_init(void) {
  outb(0x3F9, 0x00); outb(0x3FB, 0x80); outb(0x3F8, 0x03); outb(0x3F9, 0x00);
  outb(0x3FB, 0x03); outb(0x3FA, 0xC7); outb(0x3FC, 0x0B);
}
static void putc_com1(char c) {
  while ((inb(0x3FD) & 0x20) == 0) {}
  outb(0x3F8, (unsigned char)c);
}
static void puts_com1(const char *s) { while (*s) putc_com1(*s++); }
`;

/** The statement that ends a kernel run with the success status. */
export const EXIT_OK = "  qemu_exit(0);\n";

/**
 * A file that defines `void kmain(void)`: it prints `text` and a newline on COM1 (C escapes are
 * allowed in `text`), then runs the C statements of `ending`. An empty `ending` lets kmain return.
 */
export const kmainSource = (text: string, ending: string): string =>
  `${COM1_SOURCE}void kmain(void) {\n  serial_init();\n  puts_com1("${text}\\n");\n${ending}}\n`;

/** Run make in a workspace; stdout and stderr come back as text. */
export const make = (cwd: string, ...args: string[]) =>
  spawnSync("make", args, { cwd, encoding: "utf8" });

/** A scaffolded kernel workspace that also holds the given files (workspace path to text). */
export const kernelWorkspaceWith = async (
  files: Readonly<Record<string, string>>,
): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-kernel-ws-");
  const written = await scaffoldInventionRunner(workspace, "kernel", "op");
  expect(written.ok).toBe(true);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), text);
  }
  return workspace;
};

/** A scaffolded kernel workspace with `main` as src/kmain.c and the real kernel's expect file. */
export const kernelWorkspace = (
  main: string,
  expectText = "kernel ok\n",
): Promise<string> =>
  kernelWorkspaceWith({
    "src/kmain.c": main,
    "tests/boot_kernel.expect": expectText,
  });

/** Write the boot test `tests/boot_<name>.c` and its expect file. */
export const writeBootTest = async (
  workspace: string,
  name: string,
  files: { readonly main: string; readonly expect: string },
): Promise<void> => {
  await writeFile(join(workspace, `tests/boot_${name}.c`), files.main);
  await writeFile(join(workspace, `tests/boot_${name}.expect`), files.expect);
};

/** Write the pure module src/add.c with its header and the host test tests/test_add.c. */
export const writeAddModule = async (workspace: string): Promise<void> => {
  await writeFile(
    join(workspace, "src/add.h"),
    "#ifndef ADD_H\n#define ADD_H\nint add(int a, int b);\n#endif\n",
  );
  await writeFile(
    join(workspace, "src/add.c"),
    '#include "add.h"\nint add(int a, int b) { return a + b; }\n',
  );
  await writeFile(
    join(workspace, "tests/test_add.c"),
    '#include "check.h"\n#include "add.h"\nint main(void) {\n  CHECK(add(2, 3) == 5);\n  return 0;\n}\n',
  );
};

const SERIAL_H = `#ifndef SERIAL_H
#define SERIAL_H
void serial_init(void);
void serial_putc(char c);
void serial_puts(const char *s);
#endif
`;

/**
 * serial_puts prints a star as a hash. The `==` that tells the two apart stands on a line with no
 * port access, so the mutation check may change it, and the boot test fails on the changed text.
 */
const SERIAL_C = `#include "io.h"
#include "serial.h"
void serial_init(void) {
  outb(0x3F9, 0x00); outb(0x3FB, 0x80); outb(0x3F8, 0x03); outb(0x3F9, 0x00);
  outb(0x3FB, 0x03); outb(0x3FA, 0xC7); outb(0x3FC, 0x0B);
}
void serial_putc(char c) {
  while ((inb(0x3FD) & 0x20) == 0) {}
  outb(0x3F8, (unsigned char)c);
}
void serial_puts(const char *s) {
  while (*s) {
    if (*s == '*') serial_putc('#');
    else serial_putc(*s);
    s++;
  }
}
`;

const BOOT_SERIAL_C = `#include "qemu_exit.h"
#include "serial.h"
void kmain(void) {
  serial_init();
  serial_puts("serial *up*\\n");
  qemu_exit(0);
}
`;

/**
 * The files of an `arch/serial` leaf, workspace path to text: the module, its boot test and the
 * expect file of that test. The boot test prints `serial *up*`, which reaches COM1 as `serial #up#`.
 */
export const SERIAL_LEAF_FILES: Readonly<Record<string, string>> = {
  "arch/serial.h": SERIAL_H,
  "arch/serial.c": SERIAL_C,
  "tests/boot_serial.c": BOOT_SERIAL_C,
  "tests/boot_serial.expect": "serial #up#\n",
};

const BOOT_TIMEOUT_LINE = /^BOOT_TIMEOUT \?= \d+$/mu;

/**
 * Set the time limit of one QEMU run, in seconds, by rewriting the `BOOT_TIMEOUT ?=` line of the
 * workspace's Makefile. A recorded test command is `make boot TEST=<name>` and no more, and a
 * variable in the environment of the test is not sure to reach make.
 */
export const setBootTimeout = async (
  workspace: string,
  seconds: number,
): Promise<void> => {
  const path = join(workspace, "Makefile");
  const text = await readFile(path, "utf8");
  expect(text).toMatch(BOOT_TIMEOUT_LINE);
  await writeFile(
    path,
    text.replace(BOOT_TIMEOUT_LINE, `BOOT_TIMEOUT ?= ${seconds}`),
  );
};

/** A line make itself prints, such as `make: *** [Makefile:130: boot] Error 1` or `make[1]: ...`. */
const MAKE_LINE = /^make(?:\[\d+\])?: /u;

/**
 * The lines a failed recipe printed on stderr: without the empty ones, and without the lines make
 * itself adds after the failure. The last one is the FAIL line.
 */
export const recipeErrorLines = (stderr: string): string[] =>
  stderr.split("\n").filter((line) => line !== "" && !MAKE_LINE.test(line));

/**
 * The environment of a CLI call that starts tests or builders: IA's memory guard is off, so the
 * free memory of this machine does not decide the outcome of a test.
 */
export const GUARD_OFF: Readonly<Record<string, string>> = {
  REA_IA_MIN_FREE_MB: "0",
};

interface RecordedBuild {
  readonly passed: boolean;
  readonly files: string[];
  readonly test_files: string[];
  readonly test_command: string[];
}

const sortedPaths = (files: readonly { readonly path: string }[]): string[] =>
  files.map((file) => file.path).toSorted();

/**
 * What IA recorded for a node's build, read with `ia inspect-invention --view node` through the
 * built CLI: whether it passed, its files and its test files (paths, sorted) and its test command.
 * Null for a node that has no build.
 */
export const recordedBuild = async (
  workspace: string,
  node_id: string,
): Promise<RecordedBuild | null> => {
  const { exitCode, json } = await runArgs([
    "inspect-invention",
    workspace,
    "--view",
    "node",
    "--node-id",
    node_id,
  ]);
  expect(exitCode, JSON.stringify(json)).toBe(0);
  const build = json.detail?.node?.build ?? null;
  if (build === null) return null;
  return {
    passed: build.passed,
    files: sortedPaths(build.files),
    test_files: sortedPaths(build.test_files),
    test_command: build.test_command,
  };
};
