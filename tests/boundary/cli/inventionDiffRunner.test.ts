import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import {
  DIFF_STDOUT_LIMIT,
  DiffSpawnError,
  runDiffCommand,
} from "../../../src/cli/inventionDiffRunner.js";

const node = process.execPath;
const script = async (body: string): Promise<string> => {
  const dir = await createTestTempDirectory("rea-diff-runner-");
  const path = join(dir, "s.mjs");
  await writeFile(path, body);
  return path;
};
const run = (argv: readonly string[], file: string, extra = {}) =>
  runDiffCommand({
    argv,
    role: "subject",
    file,
    stdin: false,
    timeoutMs: 10_000,
    ...extra,
  });

describe("runDiffCommand", () => {
  it("appends the file path, keeps arguments literal with no shell, and captures stdout", async () => {
    const echo = await script(
      'process.stdout.write(process.argv.slice(2).join("|"));',
    );
    const result = await run([node, echo, "a b $HOME"], "case.tiny");
    expect(result).toEqual({
      code: 0,
      stdout: "a b $HOME|case.tiny",
      timedOut: false,
    });
  });

  it("gives the file's content on stdin and appends no path with stdin", async () => {
    const cat = await script(
      'let t = ""; process.stdin.on("data", (c) => (t += c)); process.stdin.on("end", () => process.stdout.write(`${process.argv.length}:${t}`));',
    );
    const input = await script("let x = 1 in x");
    const result = await run([node, cat], input, { stdin: true });
    expect(result.stdout).toBe("2:let x = 1 in x");
    expect(result.timedOut).toBe(false);
  });

  it("drains stderr, so a child that writes a lot there still finishes", async () => {
    const noisy = await script(
      'process.stderr.write("e".repeat(200000), () => process.stdout.write("ok"));',
    );
    const result = await run([node, noisy], "f", { timeoutMs: 5000 });
    expect(result).toEqual({ code: 0, stdout: "ok", timedOut: false });
  });

  it("kills a child that runs past the time limit and says so", async () => {
    const slow = await script("setTimeout(() => {}, 60000);");
    const result = await run([node, slow], "f", { timeoutMs: 200 });
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
  });

  it("rejects with DiffSpawnError naming the role when the program cannot start", async () => {
    await expect(
      runDiffCommand({
        argv: ["/nonexistent/tiny-compiler"],
        role: "oracle",
        file: "f",
        stdin: false,
        timeoutMs: 1000,
      }),
    ).rejects.toThrow(DiffSpawnError);
    await expect(run(["/nonexistent/tiny-compiler"], "f")).rejects.toThrow(
      "cannot spawn the subject /nonexistent/tiny-compiler",
    );
  });
});

// The time limit of the cases below is only a safety net for a broken output
// limit. Wherever a run ends timed out here, the output limit must have fired,
// not the time limit: a child that does not exit by itself sleeps for a minute,
// so a run that ends before the time limit could fire was ended by the output
// limit.
const SAFETY_NET = { timeoutMs: 20_000 };
const SMALL_LIMIT = { ...SAFETY_NET, maxStdoutBytes: 1000 };
const KEPT = "x".repeat(1000);
const PRINTER_LIFE_MS = 15_000;
// Both print as many bytes as their first argument says, in one write.
const PRINT_AND_SLEEP =
  'process.stdout.write("x".repeat(Number(process.argv[2]))); setTimeout(() => {}, 60000);';
const PRINT_AND_EXIT =
  'process.stdout.write("x".repeat(Number(process.argv[2])));';

describe("runDiffCommand stdout limit", () => {
  it("kills a run as soon as its stdout passes the limit and counts it as timed out", async () => {
    const printer = await script(PRINT_AND_SLEEP);
    const started = Date.now();
    const result = await run([node, printer, "5000"], "f", SMALL_LIMIT);
    expect(result).toEqual({ code: null, stdout: KEPT, timedOut: true });
    expect(Date.now() - started).toBeLessThan(SAFETY_NET.timeoutMs);
  });

  it("does not stop a run that prints exactly the limit and exits", async () => {
    const printer = await script(PRINT_AND_EXIT);
    const result = await run([node, printer, "1000"], "f", SMALL_LIMIT);
    expect(result).toEqual({ code: 0, stdout: KEPT, timedOut: false });
  });

  it("counts one byte too many as timed out, with no exit code, from a child that exits by itself", async () => {
    const printer = await script(PRINT_AND_EXIT);
    const result = await run([node, printer, "1001"], "f", SMALL_LIMIT);
    expect(result).toEqual({ code: null, stdout: KEPT, timedOut: true });
  });

  it("gives no exit code when the limit is passed after the child itself has exited with 0", async () => {
    // The child starts a printer, lets go of it and exits with 0 at once. The
    // printer prints 1001 bytes a second later and ends by itself. By then the
    // kill finds no process, so the run closes with the child's exit code 0,
    // and only the runner's own rule (a stopped run has no exit code) keeps
    // that 0 out of the result.
    const printer = await script(
      'setTimeout(() => process.stdout.write("x".repeat(1001)), 1000);',
    );
    const driver = await script(
      'import { spawn } from "node:child_process"; spawn(process.execPath, [process.argv[2]], { stdio: "inherit" }).unref();',
    );
    const result = await run([node, driver, printer], "f", SMALL_LIMIT);
    expect(result).toEqual({ code: null, stdout: KEPT, timedOut: true });
  });

  it("takes a limit below zero for zero: the first output stops the run and none of it is kept", async () => {
    const printer = await script(PRINT_AND_SLEEP);
    const limit = { ...SAFETY_NET, maxStdoutBytes: -1 };
    const result = await run([node, printer, "5"], "f", limit);
    expect(result).toEqual({ code: null, stdout: "", timedOut: true });
  });

  it("keeps only the first bytes, in order, of output that comes in several writes", async () => {
    // Ten writes of 300 bytes, 25 ms apart: 300 times 0, then 300 times 1, up to 9.
    const writer = await script(
      "let i = 0; const next = () => { if (i < 10) process.stdout.write(String(i++).repeat(300), () => setTimeout(next, 25)); }; next();",
    );
    const result = await run([node, writer], "f", SMALL_LIMIT);
    expect(result.stdout).toBe(
      "0".repeat(300) + "1".repeat(300) + "2".repeat(300) + "3".repeat(100),
    );
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
  });

  it("has a default limit, DIFF_STDOUT_LIMIT, of 8 MiB", () => {
    expect(DIFF_STDOUT_LIMIT).toBe(8 * 1024 * 1024);
  });

  it("applies DIFF_STDOUT_LIMIT to a run that names no limit", async () => {
    const printer = await script(PRINT_AND_SLEEP);
    const bytes = String(DIFF_STDOUT_LIMIT + 1);
    const started = Date.now();
    const result = await run([node, printer, bytes], "f", SAFETY_NET);
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
    // Only the length is compared, so that a failure does not print 8 MiB.
    expect(result.stdout.length).toBe(DIFF_STDOUT_LIMIT);
    expect(Date.now() - started).toBeLessThan(SAFETY_NET.timeoutMs);
  });

  it("ends a printing program that the killed child left behind", async () => {
    // The printer stops by itself after 15 s, so a failing test leaves nothing running.
    const printer = await script(
      `process.stdout.on("error", () => process.exit(1)); setInterval(() => process.stdout.write("x".repeat(1000)), 5); setTimeout(() => process.exit(0), ${PRINTER_LIFE_MS});`,
    );
    const driver = await script(
      'import { spawn } from "node:child_process"; spawn(process.execPath, [process.argv[2]], { stdio: "inherit" });',
    );
    const started = Date.now();
    const result = await run([node, driver, printer], "f", SMALL_LIMIT);
    expect(result).toEqual({ code: null, stdout: KEPT, timedOut: true });
    // The run ends when the printer lets go of the pipes. Before the printer's own stop, only the closed stdout pipe can have ended it.
    expect(Date.now() - started).toBeLessThan(PRINTER_LIFE_MS);
  });
});
