import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { COM1_SOURCE } from "./inventionKernelFixture.js";

/** Write a workspace file, making its folder first: the scaffold writes no drivers/ and no tools/. */
export const put = async (
  workspace: string,
  path: string,
  text: string,
): Promise<void> => {
  const file = join(workspace, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
};

/**
 * The lines a recipe printed on stderr, without the empty ones and without the lines make adds
 * after a failed recipe (`make: *** ...`, `make[1]: *** ...`): the last one is the FAIL line.
 */
export const recipeLines = (stderr: string): string[] =>
  stderr.split("\n").filter((line) => line !== "" && !line.startsWith("make"));

/** The start of a kmain that reads the multiboot information as 32-bit words named `mbi`. */
const INFO_START = `${COM1_SOURCE}void kmain(unsigned int magic, unsigned int info) {
  const unsigned int *mbi = (const unsigned int *)info;
  serial_init();
  if (magic != 0x2BADB002u) puts_com1("no multiboot magic\\n");
`;
const INFO_END = "  qemu_exit(0);\n}\n";

/** Prints `small memory` when mem_upper (offset 8, in KiB) is below 100000, as with -m 64M; else `large memory`. */
export const MEMORY_KMAIN = `${INFO_START}  if ((mbi[0] & 1u) != 0 && mbi[2] < 100000u)
    puts_com1("small memory\\n");
  else
    puts_com1("large memory\\n");
${INFO_END}`;

/** Prints `cmdline: ` and the command line of the multiboot information (flags bit 2, its address at offset 16). */
export const CMDLINE_KMAIN = `${INFO_START}  if ((mbi[0] & 4u) != 0) {
    puts_com1("cmdline: ");
    puts_com1((const char *)mbi[4]);
    puts_com1("\\n");
  }
${INFO_END}`;

/**
 * Prints `module: ` and the first line of the first multiboot module (flags bit 3, mods_count at
 * offset 20, mods_addr at offset 24; a module record starts with mod_start and mod_end).
 */
export const MODULE_KMAIN = `${INFO_START}  if ((mbi[0] & 8u) != 0 && mbi[5] > 0) {
    const unsigned int *module = (const unsigned int *)mbi[6];
    const char *at = (const char *)module[0];
    const char *end = (const char *)module[1];
    int shown = 0;
    puts_com1("module: ");
    while (at < end && *at != '\\n' && shown++ < 60) putc_com1(*at++);
    puts_com1("\\n");
  }
${INFO_END}`;

/** The line that BLOB_TOOL writes and MODULE_KMAIN prints back. */
export const BLOB_TEXT = "blob made by the tool";

/** A host tool: it writes build/blob.bin, named after its boot test `blob`, and prints nothing. */
export const BLOB_TOOL = `#include <stdio.h>
int main(void) {
  FILE *out = fopen("build/blob.bin", "wb");
  if (out == NULL) return 1;
  fputs("${BLOB_TEXT}\\n", out);
  return fclose(out) == 0 ? 0 : 1;
}
`;

/** A host tool that prints one line and ends with status 3. */
export const FAILING_TOOL = `#include <stdio.h>
int main(void) {
  puts("tool says no");
  return 3;
}
`;

/** A driver in drivers/ with its header, and the boot test that includes the header as `echo.h`. */
export const ECHO_DRIVER: readonly (readonly [string, string])[] = [
  [
    "drivers/echo.h",
    "#ifndef DRIVERS_ECHO_H\n#define DRIVERS_ECHO_H\nconst char *echo_text(void);\n#endif\n",
  ],
  [
    "drivers/echo.c",
    '#include "echo.h"\nconst char *echo_text(void) { return "echo from drivers"; }\n',
  ],
  [
    "tests/boot_echo.c",
    `${COM1_SOURCE}#include "echo.h"
void kmain(void) {
  serial_init();
  puts_com1(echo_text());
  puts_com1("\\n");
  qemu_exit(0);
}
`,
  ],
  ["tests/boot_echo.expect", "echo from drivers\n"],
];
