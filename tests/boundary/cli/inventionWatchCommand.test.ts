import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerInventionWatchCommand } from "../../../src/cli/inventionWatchCommand.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const serve = async (argv: readonly string[], afterStart?: () => void) => {
  const cli = Cli.create("rea-watch", { version: "0", sync: false });
  registerInventionWatchCommand(cli, pino({ level: "silent" }));
  let stdout = "";
  let exitCode = 0;
  const served = cli.serve([...argv, "--json"], {
    env: {},
    exit: (code) => {
      exitCode = code;
    },
    stdout: (text) => {
      stdout += text;
    },
  });
  afterStart?.();
  await served;
  return { exitCode, stdout };
};

/** Captures the SIGTERM listener the command installs so a test can stop the watch. */
const captureSigterm = () => {
  let listener: (() => void) | undefined;
  const spy = vi.spyOn(process, "on").mockImplementation(((
    signal: string,
    handler: () => void,
  ) => {
    if (signal === "SIGTERM") listener = handler;
    return process;
  }) as never);
  const stop = async () => {
    while (listener === undefined)
      await new Promise((resolve) => setTimeout(resolve, 5));
    listener();
  };
  return { spy, stop };
};

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("watch-invention command", () => {
  it("documents a 500 ms default debounce capped at 60000 ms", async () => {
    const result = await serve(["watch-invention", "--schema"]);
    const options = (
      JSON.parse(result.stdout) as {
        options: {
          properties: {
            debounceMs: {
              default: number;
              anyOf: { minimum?: number; maximum?: number }[];
            };
          };
        };
      }
    ).options.properties.debounceMs;
    expect(options.default).toBe(500);
    expect(options.anyOf[0]).toMatchObject({ minimum: 0, maximum: 60_000 });
  });

  it("accepts a debounce of 60000 ms and prints the stopped workspace", async () => {
    const workspace = await createTestTempDirectory("rea-watch-command-");
    const { stop } = captureSigterm();
    const result = await serve(
      ["watch-invention", workspace, "--debounce-ms", "60000"],
      () => void stop(),
    );
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ stopped: workspace });
  });

  it("refuses a debounce above 60000 ms", async () => {
    const workspace = await createTestTempDirectory("rea-watch-command-");
    const result = await serve([
      "watch-invention",
      workspace,
      "--debounce-ms",
      "60001",
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).not.toContain("stopped");
  });
});
