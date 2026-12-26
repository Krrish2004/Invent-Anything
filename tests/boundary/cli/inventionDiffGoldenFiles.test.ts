import { mkdir, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { readExpectations } from "../../../src/cli/inventionDiffGoldenFiles.js";
import { DIFF_STDOUT_LIMIT } from "../../../src/cli/inventionDiffRunner.js";
import { GOLDEN_MAX_BYTES } from "../../../src/domain/invention/inventionDiffGolden.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const SUFFIX = ".expected";

/** The path of a corpus file as `corpusFiles` gives it: relative to the current directory. */
const at = (name: string): string => join("corpus", name);

const run = (stdout: string, code = 0) => ({ code, stdout, timedOut: false });

/** A new folder whose `corpus` folder holds the named files. */
const corpus = async (texts: Record<string, string>): Promise<string> => {
  const dir = await createTestTempDirectory("rea-diff-golden-");
  await mkdir(join(dir, "corpus"));
  for (const [name, text] of Object.entries(texts))
    await writeFile(join(dir, "corpus", name), text);
  return dir;
};

/** The expectations of the named cases, read with `dir` as the current directory. */
const read = async (dir: string, cases: readonly string[]) => {
  const before = process.cwd();
  process.chdir(dir);
  try {
    return await readExpectations(
      cases.map((name) => at(name)),
      SUFFIX,
    );
  } finally {
    process.chdir(before);
  }
};

/** The result for cases whose golden files cannot be used, from `[case, reason]` pairs. */
const refused = (problems: readonly (readonly [string, string])[]) => ({
  ok: false,
  error: problems.map(([name, reason]) => ({ file: at(name), reason })),
});

describe("readExpectations", () => {
  it("reads the expected run of every case when all files are present", async () => {
    const dir = await corpus({
      "a.src": "print 1",
      "a.src.expected": "1\n",
      "b.src": "print 2",
      "b.src.expected": "2\nlast line with no newline",
    });
    expect(await read(dir, ["a.src", "b.src"])).toEqual({
      ok: true,
      value: {
        runs: new Map([
          [at("a.src"), run("1\n")],
          [at("b.src"), run("2\nlast line with no newline")],
        ]),
        files: [at("a.src.expected"), at("b.src.expected")],
      },
    });
  });

  it("takes the exit code of a case from its .exit file and lists that file", async () => {
    const dir = await corpus({
      "a.src": "exit 3",
      "a.src.exit": " 3\n",
      "a.src.expected": "error: exit 3\n",
      "b.src": "print 2",
      "b.src.expected": "2\n",
    });
    expect(await read(dir, ["a.src", "b.src"])).toEqual({
      ok: true,
      value: {
        runs: new Map([
          [at("a.src"), run("error: exit 3\n", 3)],
          [at("b.src"), run("2\n")],
        ]),
        files: [at("a.src.expected"), at("a.src.exit"), at("b.src.expected")],
      },
    });
  });

  it("takes an empty expected file as an empty expected stdout", async () => {
    const dir = await corpus({ "a.src": "print", "a.src.expected": "" });
    expect(await read(dir, ["a.src"])).toEqual({
      ok: true,
      value: {
        runs: new Map([[at("a.src"), run("")]]),
        files: [at("a.src.expected")],
      },
    });
  });

  it("gives no run and no file for no case", async () => {
    expect(await readExpectations([], SUFFIX)).toEqual({
      ok: true,
      value: { runs: new Map(), files: [] },
    });
  });

  it("reads an exit code file of 1024 bytes and refuses a larger one", async () => {
    const dir = await corpus({
      "a.src": "exit 7",
      "a.src.exit": `7${" ".repeat(1023)}`,
      "a.src.expected": "",
      "b.src": "exit 7",
      "b.src.exit": `7${" ".repeat(1024)}`,
      "b.src.expected": "",
    });
    expect(await read(dir, ["a.src"])).toEqual({
      ok: true,
      value: {
        runs: new Map([[at("a.src"), run("", 7)]]),
        files: [at("a.src.expected"), at("a.src.exit")],
      },
    });
    expect(await read(dir, ["b.src"])).toEqual(
      refused([
        ["b.src", `${at("b.src.exit")} must hold one exit code from 0 to 255`],
      ]),
    );
  });
});

describe("readExpectations problems", () => {
  it("names exactly the case whose expected file is missing", async () => {
    const dir = await corpus({
      "a.src": "print 1",
      "a.src.expected": "1\n",
      "b.src": "print 2",
      "c.src": "print 3",
      "c.src.expected": "3\n",
    });
    expect(await read(dir, ["a.src", "b.src", "c.src"])).toEqual(
      refused([
        ["b.src", `the expected file ${at("b.src.expected")} is missing`],
      ]),
    );
  });

  it("reports every bad case in case order, not only the first", async () => {
    const dir = await corpus({
      "a.src": "print 1",
      "b.src": "print 2",
      "b.src.exit": "one",
      "b.src.expected": "2\n",
      "c.src": "print 3",
      "c.src.expected": "3\n",
      "d.src": "print 4",
    });
    expect(await read(dir, ["a.src", "b.src", "c.src", "d.src"])).toEqual(
      refused([
        ["a.src", `the expected file ${at("a.src.expected")} is missing`],
        ["b.src", `${at("b.src.exit")} must hold one exit code from 0 to 255`],
        ["d.src", `the expected file ${at("d.src.expected")} is missing`],
      ]),
    );
  });

  it("refuses an .exit file that does not hold one exit code", async () => {
    const dir = await corpus({
      "a.src": "exit 256",
      "a.src.exit": "256\n",
      "a.src.expected": "",
      "b.src": "exit 1",
      "b.src.exit": "0x1",
      "b.src.expected": "",
      "c.src": "exit",
      "c.src.exit": "",
      "c.src.expected": "",
    });
    expect(await read(dir, ["a.src", "b.src", "c.src"])).toEqual(
      refused([
        ["a.src", `${at("a.src.exit")} must hold one exit code from 0 to 255`],
        ["b.src", `${at("b.src.exit")} must hold one exit code from 0 to 255`],
        ["c.src", `${at("c.src.exit")} must hold one exit code from 0 to 255`],
      ]),
    );
  });

  it("refuses an expected path that is a directory", async () => {
    const dir = await corpus({ "a.src": "print 1" });
    await mkdir(join(dir, "corpus", "a.src.expected"));
    expect(await read(dir, ["a.src"])).toEqual(
      refused([
        ["a.src", `the expected file ${at("a.src.expected")} cannot be read`],
      ]),
    );
  });

  it("refuses an .exit path that is a directory", async () => {
    const dir = await corpus({ "a.src": "print 1", "a.src.expected": "1\n" });
    await mkdir(join(dir, "corpus", "a.src.exit"));
    expect(await read(dir, ["a.src"])).toEqual(
      refused([["a.src", `${at("a.src.exit")} cannot be read`]]),
    );
  });

  it.skipIf(process.platform === "win32")(
    "says cannot be read, not missing, for an error other than a missing file",
    async () => {
      // a.src is a regular file, so a path through it fails with ENOTDIR.
      const dir = await corpus({ "a.src": "print 1" });
      const file = join("a.src", "x");
      const reason = `the expected file ${at(file)}.expected cannot be read`;
      expect(await read(dir, [file])).toEqual(refused([[file, reason]]));
    },
  );

  it("refuses an expected file larger than the limit", async () => {
    const dir = await corpus({ "a.src": "print 1", "a.src.expected": "" });
    const expected = at("a.src.expected");
    // Made longer with no data written: the file has the size and takes no room.
    await truncate(join(dir, expected), GOLDEN_MAX_BYTES + 1);
    const reason = `the expected file ${expected} is larger than 8388608 bytes`;
    expect(await read(dir, ["a.src"])).toEqual(refused([["a.src", reason]]));
  });

  it("accepts expected files up to the stdout limit of the runner", () => {
    expect(GOLDEN_MAX_BYTES).toBe(DIFF_STDOUT_LIMIT);
  });

  it("reports a case in a folder that does not exist as missing its expected file", async () => {
    const dir = await corpus({});
    const file = join("gone", "a.src");
    expect(await read(dir, [file])).toEqual(
      refused([[file, `the expected file ${at(file)}.expected is missing`]]),
    );
  });
});
