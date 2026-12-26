import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  expandInventionExpectArguments,
  registerInventionExpectCommand,
} from "../../../src/cli/inventionExpectCommand.js";

const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-expect", { version: "0", sync: false });
  registerInventionExpectCommand(cli, pino({ level: "silent" }));
  let stdout = "";
  await cli.serve([...argv], {
    env: {},
    exit: () => {},
    stdout: (text) => {
      stdout += text;
    },
  });
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { exitCode, stdout };
};

const sleeper = (print: string) => `${print}setInterval(() => {}, 1000)`;

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("invention-expect command", () => {
  it("exits 0 when the output matches and stops the program", async () => {
    const result = await serve([
      "invention-expect",
      "--json",
      "--pattern",
      "hello",
      "--timeout-ms",
      "5000",
      "--",
      "node",
      "-e",
      sleeper('console.log("hello");'),
    ]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      matched: true,
      timed_out: false,
    });
  });

  it("exits 1 with a status line on timeout", async () => {
    const result = await serve([
      "invention-expect",
      "--json",
      "--pattern",
      "hello",
      "--timeout-ms",
      "300",
      "--",
      "node",
      "-e",
      sleeper('console.log("nope");'),
    ]);
    expect(result.exitCode).toBe(1);
    const line = JSON.parse(result.stdout) as { tail: string };
    expect(line).toMatchObject({ matched: false, timed_out: true });
    expect(line.tail).toContain("nope");
  });

  it("exits 1 with the exit code when the program ends early", async () => {
    const result = await serve([
      "invention-expect",
      "--json",
      "--pattern",
      "hello",
      "--timeout-ms",
      "5000",
      "--",
      "node",
      "-e",
      "process.exit(3)",
    ]);
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      matched: false,
      exit_code: 3,
    });
  });

  it("accepts a one-character pattern and a one-item command", async () => {
    const one = await serve([
      "invention-expect",
      "--json",
      "--pattern",
      "h",
      "--",
      "node",
      "-e",
      sleeper('console.log("h");'),
    ]);
    expect(one.exitCode).toBe(0);
    expect(JSON.parse(one.stdout)).toMatchObject({ matched: true });
    const bare = await serve([
      "invention-expect",
      "--json",
      "--pattern",
      "x",
      "--",
      "true",
    ]);
    expect(bare.exitCode).toBe(1);
    expect(JSON.parse(bare.stdout)).toMatchObject({
      matched: false,
      exit_code: 0,
    });
  });

  it("refuses an empty pattern and an empty command", async () => {
    const pattern = await serve([
      "invention-expect",
      "--json",
      "--pattern",
      "",
      "--",
      "true",
    ]);
    expect(pattern.stdout).toContain("VALIDATION_ERROR");
    expect(pattern.stdout).not.toContain('"matched"');
    const command = await serve([
      "invention-expect",
      "--json",
      "--pattern",
      "x",
      "--",
    ]);
    expect(command.exitCode).toBe(1);
    expect(command.stdout).toContain("Give a command after --.");
  });
});

describe("expandInventionExpectArguments", () => {
  it("turns everything after -- into one --command-json option", () => {
    expect(
      expandInventionExpectArguments([
        "invention-expect",
        "--pattern",
        "p",
        "--",
        "node",
        "-e",
        "1",
      ]),
    ).toEqual([
      "invention-expect",
      "--pattern",
      "p",
      "--command-json",
      '["node","-e","1"]',
    ]);
    expect(expandInventionExpectArguments(["invention-expect", "--"])).toEqual([
      "invention-expect",
      "--command-json",
      "[]",
    ]);
  });

  it("passes calls without -- or for other commands through unchanged", () => {
    const plain = ["invention-expect", "--pattern", "p"];
    expect(expandInventionExpectArguments(plain)).toBe(plain);
    const other = ["other", "--", "x"];
    expect(expandInventionExpectArguments(other)).toBe(other);
    expect(expandInventionExpectArguments([])).toEqual([]);
    expect(expandInventionExpectArguments(["--", "invention-expect"])).toEqual([
      "--",
      "invention-expect",
    ]);
  });
});
