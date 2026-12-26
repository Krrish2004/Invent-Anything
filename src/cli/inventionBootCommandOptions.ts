import { z } from "incur";

import {
  BOOT_FRAME_LIMIT,
  BOOT_SUCCESS_STATUS,
} from "../domain/invention/inventionBootRun.js";
import { cliDecimalField } from "./options.js";

const pathOption = () => z.string().min(1).max(4096);

export const bootCommandOptions = z.object({
  kernel: pathOption()
    .optional()
    .describe("The multiboot kernel image, required for boots"),
  name: z
    .string()
    .regex(
      /^[A-Za-z0-9_]{1,64}$/u,
      "must be 1 to 64 letters, digits and underscores",
    )
    .default("kernel")
    .describe("The boot test name used in its failure report (default kernel)"),
  qemu: pathOption()
    .default("qemu-system-i386")
    .describe("The emulator binary"),
  argsFile: pathOption()
    .optional()
    .describe("Extra QEMU arguments, one per line"),
  expect: pathOption()
    .optional()
    .describe("Required serial output lines, in order"),
  frame: z
    .array(pathOption())
    .max(BOOT_FRAME_LIMIT)
    .default([])
    .describe(
      "Repeatable <name>=<file> expectation for a FRAME <name> request",
    ),
  timeoutMs: cliDecimalField(
    z.int().min(1).max(3_600_000).default(20_000),
  ).describe("Time limit in milliseconds (default 20000)"),
  successStatus: cliDecimalField(
    z.int().min(0).max(255).default(BOOT_SUCCESS_STATUS),
  ).describe("Passing QEMU exit status (default 1, which is qemu_exit(0))"),
  debugLog: z
    .boolean()
    .default(false)
    .describe("Also log interrupts and resets"),
  workDir: pathOption()
    .default("build/boot")
    .describe("Working directory (default build/boot)"),
  keepDir: pathOption()
    .optional()
    .describe(
      "Directory for failure artifacts (defaults to the working directory)",
    ),
  trace: pathOption()
    .optional()
    .describe("Required trace events, one name per line in order"),
  listTrace: z
    .string()
    .max(100)
    .optional()
    .describe(
      "List matching trace events from --qemu and exit without booting",
    ),
  gdb: pathOption()
    .optional()
    .describe(
      "Start QEMU paused with a debugger on this Unix socket, within the boot time limit",
    ),
  guestTests: pathOption()
    .optional()
    .describe("List of names that must report TEST <name> ok"),
  guestTestsAny: z
    .boolean()
    .default(false)
    .describe("Require at least one guest test and no failures"),
  dialog: pathOption()
    .optional()
    .describe("Serial dialog file containing expect, send and send-hex steps"),
  exitLine: z
    .boolean()
    .default(false)
    .describe("Require EXIT <code> to end the run and decide its status"),
  image: pathOption()
    .optional()
    .describe(
      "Build this guest image manifest and pass the archive as the initrd",
    ),
  imageCc: pathOption()
    .optional()
    .describe("Guest image compiler (default cc)"),
  sweep: pathOption()
    .optional()
    .describe("Run a file of smp, mem, icount or seed axes, up to 16 variants"),
});
