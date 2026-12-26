import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerInventionTraceCommand } from "../../../src/cli/inventionTraceCommand.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const DEVICE = "10ee:3000";
const PCIDEV =
  "PCIDEV 0000:00 10ee3000 0 fec00000 0 0 0 0 0 0 100000 0 0 0 0 0 0 vgem";

/** Serve one in-process call of the command; `stdout` is what the command itself printed. */
const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-trace", { version: "0", sync: false });
  registerInventionTraceCommand(cli, pino({ level: "silent" }));
  const written: string[] = [];
  const capture = (chunk: unknown): boolean => {
    written.push(String(chunk));
    return true;
  };
  const spy = vi.spyOn(process.stdout, "write").mockImplementation(capture);
  let served = "";
  let exitCode = 0;
  try {
    await cli.serve([...argv], {
      env: {},
      exit: (code) => {
        exitCode = code;
      },
      stdout: (chunk) => {
        served += chunk;
      },
    });
  } finally {
    spy.mockRestore();
  }
  return {
    exitCode: exitCode || Number(process.exitCode ?? 0),
    stdout: written.join(""),
    served,
  };
};

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("invention-trace", () => {
  it("normalizes a recorded log and exits 0", async () => {
    const dir = await createTestTempDirectory("rea-trace-cmd-");
    const input = join(dir, "log.txt");
    const output = join(dir, "out.trace");
    await writeFile(
      input,
      [
        "VERSION 20070824",
        PCIDEV,
        "W 4 2.000000 0 0xfec70008 0x80000000 0x1000 100",
      ].join("\n"),
    );
    const result = await serve([
      "invention-trace",
      "normalize",
      "--input",
      input,
      "--output",
      output,
      "--device",
      DEVICE,
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(
      `normalized 1 accesses and 0 marks into ${output}; left out: 0 accesses outside the regions, 2 other lines\n`,
    );
  });

  it("summarizes a trace file and exits 0", async () => {
    const dir = await createTestTempDirectory("rea-trace-cmd-");
    const input = join(dir, "trace.txt");
    await writeFile(input, "W32 bar0+0x0 0x1\n");
    const result = await serve([
      "invention-trace",
      "summary",
      "--input",
      input,
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(
      [
        "1 accesses (1 writes, 0 reads) of 1 registers, 0 marks",
        "registers written, in the order of their first write:",
        "  bar0+0x0 W32: 1 writes (first 0x1 at access 1, last 0x1)",
        "",
      ].join("\n"),
    );
  });

  it("refuses slice without an output and exits 1", async () => {
    const dir = await createTestTempDirectory("rea-trace-cmd-");
    const input = join(dir, "trace.txt");
    await writeFile(input, "W32 bar0+0x0 0x1\n");
    const result = await serve(["invention-trace", "slice", "--input", input]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("slice needs --output\n");
  });

  it("refuses a first that is not a decimal number before anything runs", async () => {
    const dir = await createTestTempDirectory("rea-trace-cmd-");
    const input = join(dir, "trace.txt");
    await writeFile(input, "W32 bar0+0x0 0x1\n");
    const result = await serve([
      "invention-trace",
      "slice",
      "--input",
      input,
      "--first",
      "0x10",
      "--json",
    ]);
    const refusal: unknown = JSON.parse(result.served);
    expect(refusal).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
  });

  it("slices with a repeated drop, a mask, last and keep-repeats and exits 0", async () => {
    const dir = await createTestTempDirectory("rea-trace-cmd-");
    const input = join(dir, "trace.txt");
    const output = join(dir, "slice.trace");
    await writeFile(
      input,
      [
        "W32 bar0+0x0 0xaa",
        "R32 bar0+0x4 -> 0x1",
        "R32 bar0+0x4 -> 0x1",
        "W32 bar0+0x8 0xbb",
        "W32 bar0+0x100 0xcc",
        "W32 bar0+0x0 0xdd",
      ].join("\n"),
    );
    const result = await serve([
      "invention-trace",
      "slice",
      "--input",
      input,
      "--output",
      output,
      "--drop",
      "bar0+0x0",
      "--drop",
      "bar0+0x100",
      "--mask",
      "bar0+0x8=0xf0",
      "--last",
      "5",
      "--keep-repeats",
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(
      `kept 3 of 6 accesses (2 dropped, 0 repeated reads folded) into ${output}, 65 bytes\n`,
    );
    expect(await readFile(output, "utf8")).toBe(
      "R32 bar0+0x4 -> 0x1\nR32 bar0+0x4 -> 0x1\nW32 bar0+0x8 0xbb & 0xf0\n",
    );
  });
});
