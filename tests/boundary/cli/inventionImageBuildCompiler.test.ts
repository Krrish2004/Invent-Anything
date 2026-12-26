import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { runCompiler } from "../../../src/cli/inventionImageBuildCompiler.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const node = process.execPath;
/** A program that a test leaves running ends by itself after this long, so a failing test leaves nothing behind. */
const LEFT_BEHIND_MS = 15_000;
/** A run must end well before a program that was left behind would end by itself. */
const PROMPT_MS = 10_000;
const SLEEP = `setTimeout(() => {}, ${LEFT_BEHIND_MS});`;
/** Starts a second program on the same pipes, as a compiler starts its passes and the linker. */
const START_SLEEPER = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(SLEEP)}], { stdio: "inherit" })`;

interface Limits {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

/** A folder with a node script that stands for the compiler: it runs as `node <script> <args>`. */
const site = async (body: string) => {
  const dir = await createTestTempDirectory("rea-image-cc-");
  // The .cjs name keeps the script CommonJS wherever the temp folder is.
  const script = join(dir, "cc.cjs");
  await writeFile(script, body);
  const run = async (args: readonly string[] = [], limits: Limits = {}) => {
    const result = await runCompiler({
      cc: node,
      args: [script, ...args],
      cwd: dir,
      timeoutMs: 20_000,
      ...limits,
    });
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  return { dir, run };
};

describe("runCompiler", () => {
  it("runs the compiler in the given folder, keeps arguments literal with no shell, and gives its exit status", async () => {
    const { dir, run } = await site(
      'process.exitCode = 3; process.stderr.write(process.cwd() + "\\n" + process.argv.slice(2).join("|") + "\\n");',
    );
    expect(await run(["a b", "$HOME"])).toEqual({
      status: 3,
      stopped: null,
      stderr: `${dir}\na b|$HOME\n`,
    });
  });

  it("keeps the last 1500 characters of stderr and drops stdout, however much is printed there", async () => {
    const { run } = await site(
      'process.stdout.write("o".repeat(200000)); process.stderr.write("x".repeat(3000) + "END");',
    );
    expect(await run()).toEqual({
      status: 0,
      stopped: null,
      stderr: `${"x".repeat(1497)}END`,
    });
  });

  it("gives an error for a compiler that cannot be started", async () => {
    const { dir } = await site("");
    const missing = join(dir, "no-such-cc");
    const result = await runCompiler({
      cc: missing,
      args: ["a.c"],
      cwd: dir,
      timeoutMs: 1000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain(`cannot start the compiler ${missing}: `);
  });

  it("rejects when Node refuses the command outright", async () => {
    const { dir } = await site("");
    const refused = runCompiler({
      cc: node,
      args: ["a\u0000b"],
      cwd: dir,
      timeoutMs: 1000,
    });
    await expect(refused).rejects.toThrow("null bytes");
  });
});

describe.skipIf(process.platform === "win32")(
  "runCompiler limits (skipped on Windows, which has no process groups)",
  () => {
    it("stops a compiler that runs past the time limit, together with what it started", async () => {
      const { run } = await site(`${START_SLEEPER}; ${SLEEP}`);
      const started = Date.now();
      const done = await run([], { timeoutMs: 300 });
      expect(done).toEqual({ status: null, stopped: "time", stderr: "" });
      expect(Date.now() - started).toBeLessThan(PROMPT_MS);
    });

    it("stops the compiler when the signal is aborted during the run", async () => {
      const { run } = await site(SLEEP);
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 200);
      const started = Date.now();
      const done = await run([], { signal: controller.signal });
      expect(done).toEqual({ status: null, stopped: "cancel", stderr: "" });
      expect(Date.now() - started).toBeLessThan(PROMPT_MS);
    });

    it("stops the compiler at once when the signal was aborted before the run", async () => {
      const { run } = await site(SLEEP);
      const controller = new AbortController();
      controller.abort();
      const done = await run([], { signal: controller.signal });
      expect(done).toMatchObject({ status: null, stopped: "cancel" });
    });

    it("does not wait for a program the compiler left running on its pipes", async () => {
      const { run } = await site(
        `${START_SLEEPER}.unref(); process.stderr.write("done\\n");`,
      );
      const started = Date.now();
      const done = await run();
      expect(done).toEqual({ status: 0, stopped: null, stderr: "done\n" });
      expect(Date.now() - started).toBeLessThan(PROMPT_MS);
    });
  },
);
