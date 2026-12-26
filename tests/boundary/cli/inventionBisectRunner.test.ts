import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  bisectSetupProblem,
  runBisect,
} from "../../../src/cli/inventionBisectRunner.js";
import { bisectSetup, bisectWorkspace } from "./inventionBisectWorkspace.js";

/**
 * The scripts of these cases: one that exits 1 from point 37 on, the same with a skip at 50,
 * one that always fails, a differential subject that prints another text from 20 on, its
 * oracle, a program that hangs, and one that prints its argument and a second line.
 */
const SCRIPTS = {
  "first-bad-37.mjs":
    "const n = Number(process.argv[2]); process.exit(n >= 37 ? 1 : 0);",
  "skip-at-50.mjs":
    "const n = Number(process.argv[2]); if (n === 50) process.exit(125); process.exit(n >= 37 ? 1 : 0);",
  "always-bad.mjs": "process.exit(1);",
  "diff-subject.mjs":
    'const n = Number(process.argv[2]); process.stdout.write(n < 20 ? "same\\n" : "different\\n");',
  "diff-oracle.mjs": 'process.stdout.write("same\\n");',
  "hangs.mjs": "setTimeout(() => {}, 60_000);",
  "prints-arg.mjs":
    'process.stdout.write("at " + process.argv[2] + "\\nnext\\n");',
};

/** The nine run lines of the search from 0 to 100 whose first bad point is 37. */
const NINE_RUNS = [
  "run 1: 0 good",
  "run 2: 100 bad",
  "run 3: 50 bad",
  "run 4: 25 good",
  "run 5: 37 bad",
  "run 6: 31 good",
  "run 7: 34 good",
  "run 8: 35 good",
  "run 9: 36 good",
];
const FOUND = "first bad: 37; last good: 36; 9 runs";

describe("runBisect with a test command", () => {
  it("prints the nine run lines in order and the verdict line, and is ok", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const result = await runBisect(
      bisectSetup({ test: argv("first-bad-37.mjs", "{n}"), bad: 100 }),
    );
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")).toEqual([...NINE_RUNS, FOUND]);
  });

  it("goes on at 51 when the test skips at 50", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const result = await runBisect(
      bisectSetup({ test: argv("skip-at-50.mjs", "{n}"), bad: 100 }),
    );
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")).toEqual([
      "run 1: 0 good",
      "run 2: 100 bad",
      "run 3: 50 skip",
      "run 4: 51 bad",
      "run 5: 25 good",
      "run 6: 38 bad",
      "run 7: 31 good",
      "run 8: 34 good",
      "run 9: 36 good",
      "run 10: 37 bad",
      "first bad: 37; last good: 36; 10 runs",
    ]);
  });

  it("ends without searching when the good end fails", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const result = await runBisect(
      bisectSetup({ test: argv("always-bad.mjs", "{n}"), bad: 100 }),
    );
    expect(result.ok).toBe(false);
    expect(result.text.split("\n")).toEqual([
      "run 1: 0 bad",
      "nothing to search: the test fails at the good end 0, where it must pass",
    ]);
  });

  it("ends with the message of a test command that cannot start", async () => {
    const result = await runBisect(
      bisectSetup({ test: ["/nonexistent/bisect-test", "{n}"], bad: 100 }),
    );
    expect(result.ok).toBe(false);
    expect(result.text.split("\n")).toHaveLength(1);
    expect(result.text).toContain(
      "cannot spawn the test /nonexistent/bisect-test",
    );
  });
});

describe("runBisect with an items file", () => {
  it("puts the item of each point in the command and names it in the run lines", async () => {
    const { dir, argv } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const itemsFile = join(dir, "units.txt");
    const names = Array.from({ length: 100 }, (_, index) => String(index + 1));
    await writeFile(itemsFile, `${names.join("\n")}\n`);
    const result = await runBisect(
      bisectSetup({ test: argv("first-bad-37.mjs", "{item}"), itemsFile }),
    );
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")).toEqual([
      "run 1: 0 good",
      "run 2: 100 (100) bad",
      "run 3: 50 (50) bad",
      "run 4: 25 (25) good",
      "run 5: 37 (37) bad",
      "run 6: 31 (31) good",
      "run 7: 34 (34) good",
      "run 8: 35 (35) good",
      "run 9: 36 (36) good",
      "first bad: 37 (37); last good: 36 (36); 9 runs",
    ]);
  });

  it("ends with the error of an items file that cannot be read", async () => {
    const result = await runBisect(
      bisectSetup({
        test: ["node", "run.mjs", "{n}"],
        itemsFile: "/nonexistent/units.txt",
        bad: 5,
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.text).toContain(
      "cannot read the items file /nonexistent/units.txt",
    );
  });

  it("ends with the error of an items file that names no item", async () => {
    const { dir } = await bisectWorkspace("rea-bisect-items-", {});
    const itemsFile = join(dir, "empty.txt");
    await writeFile(itemsFile, "\n# only a comment\n");
    const result = await runBisect(
      bisectSetup({ test: ["node", "run.mjs", "{n}"], itemsFile, bad: 5 }),
    );
    expect(result).toEqual({
      text: "the items file names no item",
      ok: false,
    });
  });
});

/** The differential setup: the subject at each point, the oracle given, on a file of the folder. */
const differential = async (oracle: string, timeoutMs = 20_000) => {
  const { argv, dir } = await bisectWorkspace("rea-bisect-", SCRIPTS);
  const file = join(dir, "x.c");
  await writeFile(file, "int main(void) { return 0; }\n");
  return {
    file,
    setup: bisectSetup({
      subject: argv("diff-subject.mjs", "{n}"),
      oracle: argv(oracle),
      file,
      bad: 100,
      timeoutMs,
    }),
  };
};

describe("runBisect in the differential mode", () => {
  it("finds the first point where the subject differs from the oracle", async () => {
    const { setup } = await differential("diff-oracle.mjs");
    const result = await runBisect(setup);
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")).toEqual([
      "run 1: 0 good",
      "run 2: 100 bad",
      "run 3: 50 bad",
      "run 4: 25 bad",
      "run 5: 12 good",
      "run 6: 18 good",
      "run 7: 21 bad",
      "run 8: 19 good",
      "run 9: 20 bad",
      "first bad: 20; last good: 19; 9 runs",
    ]);
  });

  it("ends when the oracle times out on the file", async () => {
    const { setup, file } = await differential("hangs.mjs", 2_000);
    const result = await runBisect(setup);
    expect(result.ok).toBe(false);
    expect(result.text).toBe(
      `the oracle timed out on ${file}, so there is nothing to compare with`,
    );
  });

  it("ends with the message of an oracle that cannot start", async () => {
    const { argv, dir } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const file = join(dir, "x.c");
    await writeFile(file, "int main(void) { return 0; }\n");
    const result = await runBisect(
      bisectSetup({
        subject: argv("diff-subject.mjs", "{n}"),
        oracle: ["/nonexistent/bisect-oracle"],
        file,
        bad: 100,
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.text).toContain(
      "cannot spawn the oracle /nonexistent/bisect-oracle",
    );
  });

  it("ends with the message of a subject that cannot start", async () => {
    const { argv, dir } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const file = join(dir, "x.c");
    await writeFile(file, "int main(void) { return 0; }\n");
    const result = await runBisect(
      bisectSetup({
        subject: ["/nonexistent/bisect-subject", "{n}"],
        oracle: argv("diff-oracle.mjs"),
        file,
        bad: 100,
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.text).toContain(
      "cannot spawn the subject /nonexistent/bisect-subject",
    );
  });
});

describe("runBisect with a describe command", () => {
  it("prints the describe lines between the run lines and the last line", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const result = await runBisect(
      bisectSetup({
        test: argv("first-bad-37.mjs", "{n}"),
        describe: argv("prints-arg.mjs", "{n}"),
        bad: 100,
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")).toEqual([
      ...NINE_RUNS,
      "describe: at 37",
      "describe: next",
      FOUND,
    ]);
  });

  it("prints one describe line when the describe command cannot start", async () => {
    const { argv } = await bisectWorkspace("rea-bisect-", SCRIPTS);
    const result = await runBisect(
      bisectSetup({
        test: argv("first-bad-37.mjs", "{n}"),
        describe: ["/nonexistent/bisect-describe"],
        bad: 100,
      }),
    );
    expect(result.ok).toBe(true);
    const lines = result.text.split("\n");
    expect(lines.at(-2)).toMatch(
      /^describe: cannot spawn the describe command \/nonexistent/u,
    );
    expect(lines.at(-1)).toBe(FOUND);
  });
});

describe("bisectSetupProblem", () => {
  it("refuses a setup that names both modes, no mode, or a subject alone", () => {
    const both = "give --test, or --subject with --oracle and --file, not both";
    const none = "give --test, or --subject with --oracle and --file";
    const alone = "--subject needs --oracle and --file";
    const test = ["node", "run.mjs", "{n}"];
    const subject = ["node", "s.mjs", "{n}"];
    expect(
      bisectSetupProblem(
        bisectSetup({ test, subject: ["node", "s.mjs"] }),
        null,
      ),
    ).toBe(both);
    expect(bisectSetupProblem(bisectSetup(), null)).toBe(none);
    expect(
      bisectSetupProblem(bisectSetup({ subject, file: "x.c" }), null),
    ).toBe(alone);
    expect(
      bisectSetupProblem(
        bisectSetup({ subject, oracle: ["node", "o.mjs"] }),
        null,
      ),
    ).toBe(alone);
    expect(
      bisectSetupProblem(bisectSetup({ test, bad: 100 }), null),
    ).toBeNull();
  });

  it("refuses a command without a token, an item token without items, a run without a bad end, and a bad end past the items", () => {
    const test = ["node", "run.mjs", "{n}"];
    expect(
      bisectSetupProblem(
        bisectSetup({ test: ["node", "run.mjs"], bad: 100 }),
        null,
      ),
    ).toBe(
      "the test command must hold {n} or {item}, else every run is the same",
    );
    expect(
      bisectSetupProblem(
        bisectSetup({
          subject: ["node", "s.mjs"],
          oracle: ["node", "o.mjs"],
          file: "x.c",
          bad: 100,
        }),
        null,
      ),
    ).toBe(
      "the subject command must hold {n} or {item}, else every run is the same",
    );
    expect(
      bisectSetupProblem(
        bisectSetup({ test: ["node", "run.mjs", "{item}"], bad: 100 }),
        null,
      ),
    ).toBe("{item} needs --items");
    expect(
      bisectSetupProblem(
        bisectSetup({ test, describe: ["node", "d.mjs", "{item}"], bad: 100 }),
        null,
      ),
    ).toBe("{item} needs --items");
    expect(
      bisectSetupProblem(
        bisectSetup({
          subject: ["node", "s.mjs", "{item}"],
          oracle: ["node", "o.mjs"],
          file: "x.c",
          bad: 100,
        }),
        null,
      ),
    ).toBe("{item} needs --items");
    expect(bisectSetupProblem(bisectSetup({ test }), null)).toBe(
      "give --bad or --items",
    );
    expect(
      bisectSetupProblem(
        bisectSetup({ test, bad: 7, itemsFile: "units.txt" }),
        ["a", "b", "c", "d", "e"],
      ),
    ).toBe("the bad end 7 is past the 5 items");
    expect(
      bisectSetupProblem(
        bisectSetup({
          test: ["node", "run.mjs", "{item}"],
          itemsFile: "units.txt",
        }),
        ["a"],
      ),
    ).toBeNull();
  });
});
