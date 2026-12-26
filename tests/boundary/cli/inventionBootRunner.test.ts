import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  BOOT_SERIAL_LIMIT,
  runBootQemu,
  type BootInvocation,
  type BootRun,
} from "../../../src/cli/inventionBootRunner.js";
import { parseBootDialog } from "../../../src/domain/invention/inventionBootDialog.js";
import { parseFrameExpectation } from "../../../src/domain/invention/inventionFrameExpect.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const node = process.execPath;

/** Where the emulator of one test lives: its folder and its script. */
interface Site {
  readonly dir: string;
  readonly script: string;
}

/**
 * Run a node script in place of QEMU. `configure` may change the invocation; it is given the
 * folder of the script, which is the work directory too.
 */
const boot = async (
  body: string,
  configure: (site: Site) => Partial<BootInvocation> = () => ({}),
): Promise<BootRun> => {
  const dir = await createTestTempDirectory("rea-boot-runner-");
  const script = join(dir, "emulator.cjs");
  await writeFile(script, body);
  const result = await runBootQemu({
    qemu: node,
    args: [script],
    monitorSocket: null,
    debugLog: null,
    frames: new Map(),
    workDir: dir,
    timeoutMs: 20_000,
    ...configure({ dir, script }),
  });
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** True once no process has this id; a killed process may take a moment to disappear. */
const gone = async (pid: number): Promise<boolean> => {
  for (let tries = 0; tries < 100; tries += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
};

/** Prints the frame request given as its argument, then what it reads from stdin, and exits 1. */
const REQUEST_AND_ECHO =
  'process.stdout.write("FRAME " + process.argv[2] + "\\n"); process.stdin.once("data", (data) => process.stdout.write("got " + JSON.stringify(String(data)) + "\\n", () => process.exit(1)));';
const SLEEP = "setTimeout(() => {}, 60000);";
/** Writes a log over the test's limit into the file given as its argument, 300 ms after it starts; ends by itself after 10 s. */
const LATE_LOG =
  'setTimeout(() => require("node:fs").writeFileSync(process.argv[1], "x".repeat(5000)), 300); setTimeout(() => {}, 10000);';

describe("runBootQemu", () => {
  it("collects the serial output and the exit status", async () => {
    const run = await boot(
      'process.stdout.write("one\\ntwo\\n"); process.exitCode = 3;',
    );
    expect(run).toEqual({
      exit: { status: 3, signal: null, timedOut: false },
      stopped: null,
      serial: "one\ntwo\n",
      stderr: "",
      hang: [],
      frames: 0,
      frameFailures: [],
    });
  });

  it("keeps a character whole when a chunk cuts it in two", async () => {
    const run = await boot(
      "process.stdout.write(Buffer.from([0xc3])); setTimeout(() => process.stdout.write(Buffer.from([0xa9, 0x0a])), 100);",
    );
    expect(run.serial).toBe(`${String.fromCodePoint(0xe9)}\n`);
  });

  it("keeps only the end of what the emulator prints on stderr", async () => {
    const run = await boot(
      'process.stderr.write("e".repeat(5000) + "the end", () => process.exit(1));',
    );
    expect(run.stderr).toHaveLength(2000);
    expect(run.stderr.endsWith("the end")).toBe(true);
    expect(run.exit.status).toBe(1);
  });

  it("returns an error when the emulator cannot be started", async () => {
    const result = await runBootQemu({
      qemu: "/nonexistent/qemu-system-none",
      args: [],
      monitorSocket: null,
      debugLog: null,
      frames: new Map(),
      workDir: ".",
      timeoutMs: 1000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(
      /^cannot start \/nonexistent\/qemu-system-none: /u,
    );
  });

  it("acknowledges a refused frame request with one newline and counts it as a failure", async () => {
    const run = await boot(REQUEST_AND_ECHO, ({ script }) => ({
      args: [script, "bad name"],
    }));
    expect(run.serial).toBe('FRAME bad name\ngot "\\n"\n');
    expect(run.frames).toBe(0);
    expect(run.frameFailures).toHaveLength(1);
    expect(run.frameFailures[0]).toContain('must be "FRAME <name>"');
  });

  it("acknowledges a frame that nobody expects and counts it as a failure", async () => {
    const run = await boot(REQUEST_AND_ECHO, ({ script }) => ({
      args: [script, "shot"],
    }));
    expect(run.serial).toBe('FRAME shot\ngot "\\n"\n');
    expect(run.frameFailures).toEqual([
      "frame shot was requested, but no frame file gives its expectation",
    ]);
  });

  it("counts an expected frame that was never requested as a failure", async () => {
    const expectation = parseFrameExpectation("size 1 1", "shot.frame");
    if (!expectation.ok) throw new Error(expectation.error);
    const run = await boot("process.exitCode = 1;", ({ dir }) => ({
      frames: new Map([["shot", expectation.value]]),
      monitorSocket: join(dir, "monitor.sock"),
    }));
    expect(run.frameFailures).toEqual([
      'frame shot was never requested: the kernel did not print the line "FRAME shot"',
    ]);
  });
});

describe("runBootQemu guest protocol", () => {
  it("drives a serial dialog and stops on the guest exit line", async () => {
    const dialog = parseBootDialog(
      "expect login: \nsend user\nexpect ready\n",
      "boot.dialog",
    );
    if (!dialog.ok) throw new Error(dialog.error);
    const run = await boot(
      'process.stdout.write("login: "); process.stdin.once("data", (data) => { if (String(data) !== "user\\n") process.exit(4); process.stdout.write("ready\\nTEST login ok\\nEXIT 0\\n"); }); setTimeout(() => {}, 10000);',
      () => ({
        guest: {
          tests: ["login"],
          dialog: { file: "boot.dialog", steps: dialog.value },
          exitLine: true,
        },
      }),
    );
    expect(run.exit.timedOut).toBe(false);
    expect(run.stopped).toBeNull();
    expect(run.guest).toMatchObject({
      state: { exit: 0, results: [{ name: "login", ok: true }] },
      dialog: { ok: true, value: "3 dialog steps done" },
    });
  });
});

describe("runBootQemu limits", () => {
  it("kills the emulator and everything it started at the time limit", async () => {
    const run = await boot(
      `const { spawn } = require("node:child_process"); const child = spawn(process.execPath, ["-e", ${JSON.stringify(SLEEP)}], { stdio: "inherit" }); process.stdout.write(process.pid + " " + child.pid + "\\n"); ${SLEEP}`,
      () => ({ timeoutMs: 2000 }),
    );
    expect(run.exit).toEqual({
      status: null,
      signal: "SIGKILL",
      timedOut: true,
    });
    expect(run.stopped).toBeNull();
    const pids = run.serial.trim().split(" ").map(Number);
    expect(pids).toHaveLength(2);
    for (const pid of pids) expect(await gone(pid)).toBe(true);
  });

  it("stops the emulator when the signal is aborted, before or during the run", async () => {
    const before = await boot(SLEEP, () => ({ signal: AbortSignal.abort() }));
    expect(before.stopped).toBe("the run was cancelled");
    expect(before.exit.timedOut).toBe(false);
    const during = new AbortController();
    setTimeout(() => during.abort(), 300);
    const started = Date.now();
    const run = await boot(SLEEP, () => ({ signal: during.signal }));
    expect(run.stopped).toBe("the run was cancelled");
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it("stops a run whose serial output passes the limit", async () => {
    const started = Date.now();
    const run = await boot(
      `process.stdout.write("x".repeat(${BOOT_SERIAL_LIMIT + 1})); ${SLEEP}`,
    );
    expect(run.stopped).toContain("characters of serial output");
    expect(run.exit.timedOut).toBe(false);
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it("stops a run whose debug log passes its limit", async () => {
    const started = Date.now();
    const run = await boot(
      `require("node:fs").writeFileSync(process.argv[2], "x".repeat(5000)); ${SLEEP}`,
      ({ dir, script }) => ({
        args: [script, join(dir, "qemu.log")],
        debugLog: join(dir, "qemu.log"),
        maxLogBytes: 1000,
      }),
    );
    expect(run.stopped).toContain("log passed its size limit");
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it("ends although a process the emulator left behind still holds its pipes", async () => {
    // The process left behind leads a group of its own, so the harness cannot kill it; it ends by itself after 10 s.
    const started = Date.now();
    const run = await boot(
      'require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { stdio: "inherit", detached: true }).unref(); process.stdout.write("left\\n", () => process.exit(1));',
    );
    expect(run.exit).toEqual({ status: 1, signal: null, timedOut: false });
    expect(run.serial).toBe("left\n");
    expect(Date.now() - started).toBeLessThan(8000);
  });

  it("does not take a debug log that grows after the emulator exited for an overflow", async () => {
    // The process left behind holds the pipes, so the run ends a second after the exit; meanwhile it writes the log.
    const run = await boot(
      `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(LATE_LOG)}, process.argv[2]], { stdio: "inherit", detached: true }).unref(); process.exit(1);`,
      ({ dir, script }) => ({
        args: [script, join(dir, "qemu.log")],
        debugLog: join(dir, "qemu.log"),
        maxLogBytes: 1000,
      }),
    );
    expect(run.exit).toEqual({ status: 1, signal: null, timedOut: false });
    expect(run.stopped).toBeNull();
  });
});
