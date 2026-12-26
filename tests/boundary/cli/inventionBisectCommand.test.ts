import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerInventionBisectCommand } from "../../../src/cli/inventionBisectCommand.js";
import { bisectWorkspace } from "./inventionBisectWorkspace.js";

/** Serve one in-process call of the command; `stdout` is what the command itself printed. */
const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-bisect", { version: "0", sync: false });
  registerInventionBisectCommand(cli, pino({ level: "silent" }));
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

/** A folder holding the script that exits 1 from point 37 on, and the command's name with its options. */
const workspace = async () => {
  const site = await bisectWorkspace("rea-bisect-command-", {
    "first-bad-37.mjs":
      "const n = Number(process.argv[2]); process.exit(n >= 37 ? 1 : 0);",
  });
  const flags = [
    "invention-bisect",
    "--test",
    JSON.stringify(site.argv("first-bad-37.mjs", "{n}")),
    "--good",
    "0",
    "--bad",
    "100",
  ];
  return { flags };
};

describe("invention-bisect", () => {
  it("prints the report of a search that finds its point and exits 0", async () => {
    const { flags } = await workspace();
    const result = await serve(flags);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.split("\n")).toEqual([
      "run 1: 0 good",
      "run 2: 100 bad",
      "run 3: 50 bad",
      "run 4: 25 good",
      "run 5: 37 bad",
      "run 6: 31 good",
      "run 7: 34 good",
      "run 8: 35 good",
      "run 9: 36 good",
      "first bad: 37; last good: 36; 9 runs",
      "",
    ]);
  });

  it("exits 1 for a refusal", async () => {
    const { flags } = await workspace();
    const result = await serve([
      ...flags,
      "--test",
      JSON.stringify([process.execPath, "run.mjs"]),
    ]);
    expect(result.stdout).toBe(
      "the test command must hold {n} or {item}, else every run is the same\n",
    );
    expect(result.exitCode).toBe(1);
  });

  it("prints why an argv option is not a JSON array of strings, and exits 1", async () => {
    const { flags } = await workspace();
    const result = await serve([...flags, "--test", "node run.mjs {n}"]);
    expect(result.stdout).toBe("--test must be a JSON array of strings\n");
    expect(result.exitCode).toBe(1);
  });

  it("refuses a bad end that is not a decimal number before anything runs", async () => {
    const { flags } = await workspace();
    const result = await serve([...flags, "--bad", "0x10", "--json"]);
    const refusal: unknown = JSON.parse(result.served);
    expect(refusal).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
  });
});
