import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  corpusFiles,
  parseArgv,
} from "../../../src/cli/inventionDiffCommand.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const REA_CLI = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../scripts/ia.mjs",
);

const UPPER =
  'process.stdout.write(require("fs").readFileSync(process.argv[2], "utf8").toUpperCase());';
const UPPER_STDIN =
  'process.stdout.write(require("fs").readFileSync(0, "utf8").toUpperCase());';

let dir = "";
const script = async (name: string, body: string): Promise<string> => {
  const path = join(dir, name);
  await writeFile(path, body);
  return path;
};

const diff = (
  subject: readonly string[],
  oracle: readonly string[],
  corpus: string,
  extra: readonly string[] = [],
) =>
  spawnSync(
    process.execPath,
    [
      REA_CLI,
      "invention-diff",
      "--subject",
      JSON.stringify(subject),
      "--oracle",
      JSON.stringify(oracle),
      "--corpus",
      corpus,
      ...extra,
    ],
    { encoding: "utf8", cwd: dir },
  );

const setup = async (): Promise<void> => {
  dir = await createTestTempDirectory("rea-diff-");
  await mkdir(join(dir, "good"));
  await mkdir(join(dir, "bad"));
  for (const name of ["a", "b", "c"])
    await writeFile(join(dir, "good", `${name}.txt`), `case ${name}\nline 2\n`);
  await writeFile(join(dir, "bad", "a.txt"), "same\n");
  await writeFile(join(dir, "bad", "b.txt"), "x\nBREAK\n");
};

describe("invention-diff", () => {
  it("prints N of N cases match and exits 0 when all match", async () => {
    await setup();
    const oracle = await script("oracle.cjs", UPPER);
    const subject = await script("subject.cjs", `${UPPER}`);
    const result = diff(["node", subject], ["node", oracle], "good/*.txt");
    expect(result.stdout).toBe("3 of 3 cases match\n");
    expect(result.status).toBe(0);
  });

  it("exits 1 with a report for one mismatch", async () => {
    await setup();
    const oracle = await script("oracle2.cjs", UPPER);
    const subject = await script(
      "subject2.cjs",
      'const t = require("fs").readFileSync(process.argv[2], "utf8").toUpperCase(); process.stdout.write(t.replace("BREAK", "BROKEN"));',
    );
    const result = diff(["node", subject], ["node", oracle], "bad/*.txt");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("bad/b.txt");
    expect(result.stdout).toContain("subject exit 0, oracle exit 0");
    expect(result.stdout).toContain("first difference at line 2");
    expect(result.stdout).toContain("1 of 2 cases match");
  });

  it("fails when the corpus matches no file", async () => {
    await setup();
    const oracle = await script("oracle3.cjs", UPPER);
    const result = diff(["node", oracle], ["node", oracle], "nothing/*.txt");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("the corpus nothing/*.txt matched no file");
  });

  it("gives the content on stdin with --stdin and appends no path", async () => {
    await setup();
    const oracle = await script("oracle4.cjs", UPPER_STDIN);
    const result = diff(["node", oracle], ["node", oracle], "good/*.txt", [
      "--stdin",
    ]);
    expect(result.stdout).toBe("3 of 3 cases match\n");
    expect(result.status).toBe(0);
  });

  it("fails with the spawn error when the subject cannot be spawned", async () => {
    await setup();
    const oracle = await script("oracle5.cjs", UPPER);
    const result = diff(
      ["no-such-program-xyz"],
      ["node", oracle],
      "good/*.txt",
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(
      /cannot spawn the subject no-such-program-xyz/u,
    );
  });

  it("counts a timeout as a mismatch", async () => {
    await setup();
    const slow = await script("slow.cjs", "setTimeout(() => {}, 5000);");
    const oracle = await script("oracle6.cjs", UPPER);
    const result = diff(["node", slow], ["node", oracle], "bad/a.txt", [
      "--timeout-ms",
      "300",
    ]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("timed out");
  });

  it("rejects an argv that is not a JSON array of strings", async () => {
    await setup();
    const result = diff("node" as never, ["node"], "good/*.txt");
    expect(result.status).toBe(1);
  });
});

describe("invention-diff argument parsing and corpus", () => {
  it("parses a JSON argv array and refuses anything else", () => {
    expect(parseArgv("subject", '["node","bin/a.mjs"]')).toEqual([
      "node",
      "bin/a.mjs",
    ]);
    expect(() => parseArgv("subject", "node bin/a.mjs")).toThrow(
      "--subject must be a JSON array of strings",
    );
    expect(() => parseArgv("oracle", "[]")).toThrow(
      "--oracle must be a JSON array of 1 to 32 strings",
    );
    expect(() =>
      parseArgv("oracle", JSON.stringify(Array(33).fill("x"))),
    ).toThrow("1 to 32 strings");
  });

  it("lists the matching regular files, sorted, and none for an empty glob", async () => {
    const dir = await createTestTempDirectory("rea-diff-corpus-");
    await mkdir(join(dir, "corpus", "nested.tiny"), { recursive: true });
    await writeFile(join(dir, "corpus", "b.tiny"), "1");
    await writeFile(join(dir, "corpus", "a.tiny"), "2");
    const before = process.cwd();
    process.chdir(dir);
    try {
      expect(await corpusFiles("corpus/*.tiny")).toEqual([
        join("corpus", "a.tiny"),
        join("corpus", "b.tiny"),
      ]);
      expect(await corpusFiles("missing/*.tiny")).toEqual([]);
    } finally {
      process.chdir(before);
    }
  });
});

const GOLDEN = ["--expected-ext", ".expected"];

/** Like `diff`, with no oracle: what the subject is compared with comes from `extra`. */
const suite = (
  subject: readonly string[],
  corpus: string,
  extra: readonly string[],
) =>
  spawnSync(
    process.execPath,
    [
      REA_CLI,
      "invention-diff",
      "--subject",
      JSON.stringify(subject),
      "--corpus",
      corpus,
      ...extra,
    ],
    { encoding: "utf8", cwd: dir },
  );

/** The corpus of `setup` with the expected file of each good case, and the path of the upper-casing subject. */
const goldenSetup = async (): Promise<string> => {
  await setup();
  for (const name of ["a", "b", "c"])
    await writeFile(
      join(dir, "good", `${name}.txt.expected`),
      `CASE ${name.toUpperCase()}\nLINE 2\n`,
    );
  return script("upper.cjs", UPPER);
};

describe("invention-diff suite options", () => {
  it("passes in golden mode when every case prints its expected file", async () => {
    const subject = await goldenSetup();
    const result = suite(["node", subject], "good/*.txt", GOLDEN);
    expect(result.stdout).toBe("3 of 3 cases match\n");
    expect(result.status).toBe(0);
  });

  it("exits 1 in golden mode and shows the expected stdout of a wrong expected file", async () => {
    const subject = await goldenSetup();
    await writeFile(join(dir, "good", "b.txt.expected"), "WRONG\n");
    const result = suite(["node", subject], "good/*.txt", GOLDEN);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("MISMATCH good/b.txt");
    expect(result.stdout).toContain("subject exit 0, expected exit 0");
    expect(result.stdout).toContain('expected stdout: "WRONG\\n"');
    expect(result.stdout).toContain("2 of 3 cases match");
  });

  it("exits 1 when both an oracle and expected files are given, and when neither is", async () => {
    const subject = await goldenSetup();
    const argv = ["node", subject];
    const both = diff(argv, argv, "good/*.txt", GOLDEN);
    const neither = suite(argv, "good/*.txt", []);
    for (const result of [both, neither]) {
      expect(result.stdout).toBe(
        "give exactly one of --oracle and --expected-ext\n",
      );
      expect(result.status).toBe(1);
    }
  });

  it("passes when the one failing case is on the expected-failures list", async () => {
    const subject = await goldenSetup();
    await writeFile(join(dir, "good", "b.txt.expected"), "WRONG\n");
    await writeFile(join(dir, "known.txt"), "good/b.txt: not done yet\n");
    const listed = [...GOLDEN, "--expected-failures", "known.txt"];
    const result = suite(["node", subject], "good/*.txt", listed);
    expect(result.stdout).toBe("2 of 3 cases match, 1 expected failure\n");
    expect(result.status).toBe(0);
  });

  it("prints the first failing stage of a failing case and one summary line for its folder", async () => {
    const subject = await goldenSetup();
    await writeFile(join(dir, "good", "b.txt.expected"), "WRONG\n");
    const argv = ["node", subject];
    const stages = JSON.stringify([{ name: "parse", argv }]);
    const extra = [...GOLDEN, "--summary", "--stages", stages];
    const result = suite(argv, "good/*.txt", extra);
    expect(result.stdout).toContain(
      "  first failing stage: parse (first difference at line 1)\ngood: 2 of 3 cases match\n2 of 3 cases match\n",
    );
    expect(result.status).toBe(1);
  });
});
