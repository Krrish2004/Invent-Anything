import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { COM1_SOURCE } from "./inventionKernelFixture.js";

const entrypoint = fileURLToPath(
  new URL("../../scripts/ia.mjs", import.meta.url),
);

/**
 * Asks the built CLI for the help of `invention-boot`, started as tests/fixtures/inventionV18Cli.ts
 * starts the CLI. An unknown command also exits 0 with `--help` (it shows the root help), so the
 * text decides: only the command's own help names it. False when dist is missing or the command is
 * not registered yet.
 */
const HELP_PROBE = spawnSync(
  process.execPath,
  [entrypoint, "invention-boot", "--help"],
  {
    env: { PATH: process.env.PATH, REA_LOG_LEVEL: "silent" },
    encoding: "utf8",
  },
);

/** True when the built rea CLI knows `invention-boot`, so `make boot` can reach the boot harness. */
export const haveBootHarness =
  HELP_PROBE.status === 0 &&
  HELP_PROBE.stdout.includes("Usage: ia invention-boot");

/**
 * A kmain that fills the VGA text screen with one colour (a space with attribute 0x1F: white on
 * blue in the 16-colour text palette), hides the blinking cursor, prints `kernel ok`, asks for the
 * frame of each name in `frames` with frame_request of arch/frame.h and ends with qemu_exit(0).
 */
export const vgaKernel = (frames: readonly string[]): string =>
  `${COM1_SOURCE}#include "frame.h"
void kmain(void) {
  volatile unsigned short *text = (volatile unsigned short *)0xB8000;
  int i;
  serial_init();
  outb(0x3D4, 0x0A);
  outb(0x3D5, 0x20);
  for (i = 0; i < 80 * 25; i++) text[i] = 0x1F20;
  puts_com1("kernel ok\\n");
${frames.map((frame) => `  frame_request("${frame}");\n`).join("")}  qemu_exit(0);
}
`;

/**
 * The frame file of the screen vgaKernel draws. The QEMU text screen is assumed 720x400 pixels
 * with its blue between 0000a8 and 0000aa (the assumptions of wave A's real-QEMU test), so
 * 0000aa with tolerance 4 stands for it.
 */
export const BLUE_FRAME =
  "tolerance 4\nsize 720 400\npixel 0 0 0000aa\nrect 16 16 64 32 0000aa\n";
