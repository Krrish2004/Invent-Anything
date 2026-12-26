import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  probeOf,
  runDescribe,
} from "../../../src/cli/inventionBisectRunnerProbes.js";
import { bisectSetup, bisectWorkspace } from "./inventionBisectWorkspace.js";

/**
 * The scripts of these cases, apart from the ones of the runner tests: one whose exit code
 * tells the three verdicts, a differential subject and its oracle, a program that hangs, one
 * that prints two lines, a subject that reads the file on stdin and uppercases it with its
 * fixed uppercased text, and one that prints a line of 4001 characters, a spaced line and a
 * blank line.
 */
const SCRIPTS = {
  "verdicts.mjs":
    "const n = Number(process.argv[2]); process.exit(n < 10 ? 0 : n === 10 ? 125 : 2);",
  "left.mjs":
    'const n = Number(process.argv[2]); process.stdout.write(n < 5 ? "a\\n" : "b\\n");',
  "right.mjs": 'process.stdout.write("a\\n");',
  "waits.mjs": "setTimeout(() => {}, 60_000);",
  "says-two-lines.mjs": 'process.stdout.write("line one\\nline two\\n");',
  "reads-stdin-upper.mjs":
    'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync(0, "utf8").toUpperCase());',
  "upper-fixed.mjs": 'process.stdout.write("INT MAIN(VOID) { RETURN 0; }\\n");',
  "long-lines.mjs":
    'process.stdout.write("x".repeat(4001) + "\\nspaced  \\n\\nlast\\n");',
};

describe("probeOf in the test mode", () => {
  it("reads the exit code of the test command at a point: good, skip and bad", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-probe-", SCRIPTS);
    const probe = await probeOf(
      bisectSetup({ test: argv("verdicts.mjs", "{n}") }),
      null,
    );
    if (!probe.ok) throw new Error(probe.error);
    expect(await probe.value(5)).toBe("good");
    expect(await probe.value(10)).toBe("skip");
    expect(await probe.value(20)).toBe("bad");
  });
});

/** The differential probe setup: the subject at each point, the oracle given, on a file of the folder. */
const differential = async (oracle: string, timeoutMs = 20_000) => {
  const { argv, dir } = await bisectWorkspace("rea-bisect-probe-", SCRIPTS);
  const file = join(dir, "case.c");
  await writeFile(file, "int main(void) { return 0; }\n");
  return {
    file,
    setup: bisectSetup({
      subject: argv("left.mjs", "{n}"),
      oracle: argv(oracle),
      file,
      timeoutMs,
    }),
  };
};

describe("probeOf in the differential mode", () => {
  it("calls the point good when the subject matches the one oracle run, else bad", async () => {
    const { setup } = await differential("right.mjs");
    const probe = await probeOf(setup, null);
    if (!probe.ok) throw new Error(probe.error);
    expect(await probe.value(3)).toBe("good");
    expect(await probe.value(7)).toBe("bad");
  });

  it("errors when the oracle times out on the file", async () => {
    const { setup, file } = await differential("waits.mjs", 1_500);
    const probe = await probeOf(setup, null);
    expect(probe).toEqual({
      ok: false,
      error: `the oracle timed out on ${file}, so there is nothing to compare with`,
    });
  });

  it("gives the file's content on stdin when the setup says so", async () => {
    const { argv, dir } = await bisectWorkspace("rea-bisect-probe-", SCRIPTS);
    const file = join(dir, "case.c");
    await writeFile(file, "int main(void) { return 0; }\n");
    const probe = await probeOf(
      bisectSetup({
        subject: argv("reads-stdin-upper.mjs", "{n}"),
        oracle: argv("upper-fixed.mjs"),
        file,
        stdin: true,
      }),
      null,
    );
    if (!probe.ok) throw new Error(probe.error);
    expect(await probe.value(3)).toBe("good");
  });
});

describe("runDescribe", () => {
  it("prints each line of the stdout with describe: before it", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-probe-", SCRIPTS);
    const lines = await runDescribe(
      bisectSetup({ describe: argv("says-two-lines.mjs", "{n}") }),
      null,
      37,
    );
    expect(lines).toEqual(["describe: line one", "describe: line two"]);
  });

  it("prints one line when the command cannot start", async () => {
    const lines = await runDescribe(
      bisectSetup({ describe: ["/nonexistent/bisect-describe"] }),
      null,
      1,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^describe: cannot spawn the describe command \/nonexistent/u,
    );
  });

  it("prints one line when the command times out", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-probe-", SCRIPTS);
    const lines = await runDescribe(
      bisectSetup({ describe: argv("waits.mjs"), timeoutMs: 1_500 }),
      null,
      1,
    );
    expect(lines).toEqual(["describe: timed out"]);
  });

  it("prints nothing when no describe command is named", async () => {
    expect(await runDescribe(bisectSetup(), null, 1)).toEqual([]);
  });

  it("cuts each line at 4000 characters, trims end whitespace and drops blank lines", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-probe-", SCRIPTS);
    const lines = await runDescribe(
      bisectSetup({ describe: argv("long-lines.mjs") }),
      null,
      1,
    );
    expect(lines).toEqual([
      "describe: " + "x".repeat(4000),
      "describe: spaced",
      "describe: last",
    ]);
  });
});
