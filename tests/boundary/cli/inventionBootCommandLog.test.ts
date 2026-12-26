import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  debugLogSummary,
  readEnds,
} from "../../../src/cli/inventionBootCommandLog.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** The path of a new file that holds `text`. */
const fileWith = async (text: string): Promise<string> => {
  const dir = await createTestTempDirectory("rea-boot-log-");
  const path = join(dir, "qemu.log");
  await writeFile(path, text);
  return path;
};

/** Five lines of five bytes each. */
const LINES = "aaaa\nbbbb\ncccc\ndddd\neeee\n";

describe("readEnds", () => {
  it("returns a file of at most twice the byte count whole", async () => {
    const path = await fileWith(LINES);
    expect(await readEnds(path, 100)).toBe(LINES);
    expect(await readEnds(path, 25)).toBe(LINES);
    expect(await readEnds(path, 13)).toBe(LINES);
    expect(await readEnds(await fileWith(""), 8)).toBe("");
  });

  it("keeps a character whole that lies across the two pieces of a short file", async () => {
    const text = "aé\n";
    expect(await readEnds(await fileWith(text), 2)).toBe(text);
  });

  it("returns both ends of a longer file with an empty line between them, without the lines the cuts run through", async () => {
    const path = await fileWith(LINES);
    expect(await readEnds(path, 12)).toBe("aaaa\nbbbb\n\ndddd\neeee\n");
    expect(await readEnds(path, 7)).toBe("aaaa\n\neeee\n");
  });

  it("returns nothing of a long file that is one line", async () => {
    expect(await readEnds(await fileWith("x".repeat(40)), 8)).toBe("\n");
  });

  it("rejects when the file cannot be read", async () => {
    const dir = await createTestTempDirectory("rea-boot-log-");
    await expect(readEnds(join(dir, "missing.log"), 8)).rejects.toThrow();
  });
});

/** What QEMU logs for one timer tick, shortened: the interrupt, its record and a register dump. */
const TICK = [
  "Servicing hardware INT=0x20",
  "     0: v=20 e=0000 i=0 cpl=0 IP=0008:00100040 pc=00100040 SP=0010:00104ff0 env->regs[R_EAX]=00000000",
  ...Array.from({ length: 8 }, () => "EAX=00000000 EBX=00000000 ECX=00000000"),
  "",
].join("\n");
const PAGE_FAULT_LOG =
  "check_exception old: 0xffffffff new 0xe\n     1: v=0e e=0002 i=0 cpl=0 IP=0008:00100123 pc=00100123 SP=0010:00104ff0 CR2=00000000\n";
const PROTECTION_FAULT_LOG =
  "check_exception old: 0xffffffff new 0xd\n     2: v=0d e=0010 i=0 cpl=0 IP=0008:00100200 pc=00100200 SP=0010:00104ff0 env->regs[R_EAX]=00000000\n";
const PAGE_FAULT =
  "exception 0x0e (page fault) at EIP 0x00100123, error code 0x0002, CR2 0x00000000";
const PROTECTION_FAULT =
  "exception 0x0d (general protection fault) at EIP 0x00100200, error code 0x0010";
const MIB = 1024 * 1024;

describe("debugLogSummary", () => {
  it("is empty when QEMU wrote no log", async () => {
    const dir = await createTestTempDirectory("rea-boot-log-");
    expect(await debugLogSummary(join(dir, "qemu.log"))).toBe("");
  });

  it("sums up the faults of a short log", async () => {
    const path = await fileWith(`${TICK}${PAGE_FAULT_LOG}`);
    expect(await debugLogSummary(path)).toBe(PAGE_FAULT);
  });

  it("finds the faults at the end of a log whose first megabytes are timer ticks", async () => {
    // More than 2 MiB of ticks: the middle of this log is not read.
    const ticks = TICK.repeat(Math.ceil((2.2 * MIB) / TICK.length));
    const ending = `${PROTECTION_FAULT_LOG}Triple fault\nCPU Reset (CPU 0)\n`;
    const path = await fileWith(`${PAGE_FAULT_LOG}${ticks}${ending}`);
    const summary = await debugLogSummary(path);
    expect(summary.split("\n").slice(0, 3)).toEqual([
      PAGE_FAULT,
      `then ${PROTECTION_FAULT}`,
      "then a triple fault and CPU reset",
    ]);
  });
});
