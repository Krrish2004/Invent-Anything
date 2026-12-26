import { existsSync } from "node:fs";
import { chmod, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  registerInventionFuzzCommand,
  runFuzz,
} from "../../../src/cli/inventionFuzzCommand.js";
import {
  FUZZ_BANG_3,
  FUZZ_SEED_3,
  FUZZ_UPPER_3,
  fuzzWorkspace,
} from "./inventionFuzzWorkspace.js";

const node = process.execPath;

/**
 * The scripts of these cases alone: a generator that fails for seed 2 alone, one that gives every
 * seed the same input, a program that only exits with code 1, and a subject without the planted
 * fault that reads stdin alone.
 */
const EXTRA = {
  "fails-on-2.mjs":
    'const seed = process.argv.at(-1); if (seed === "2") process.exit(2); process.stdout.write("v = " + seed + "\\n");',
  "same.mjs": 'process.stdout.write("same\\n");',
  "refuses.mjs": "process.exit(1);",
  "from-stdin.mjs":
    'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync(0, "utf8").toUpperCase());',
};

const SAME_INPUT =
  "every seed gave the same input, so the run proves nothing; the generator must use its seed";
const SILENT_ORACLE =
  "the oracle gave no output and a non-zero exit code for every input, so the run proves nothing";

const content = (path: string): Promise<string> => readFile(path, "utf8");

/** The shared workspace, and the command's name with its three argv options. */
const workspace = async () => {
  const site = await fuzzWorkspace("rea-fuzz-", EXTRA);
  const flags = [
    "invention-fuzz",
    "--generator",
    JSON.stringify(site.argv("gen.mjs")),
    "--subject",
    JSON.stringify(site.argv("subject.mjs")),
    "--oracle",
    JSON.stringify(site.argv("oracle.mjs")),
  ];
  return { ...site, flags };
};

describe("runFuzz", () => {
  it("prints N of N seeds match when every seed matches", async () => {
    const { setup, work, saved } = await workspace();
    expect(await runFuzz(setup({ seedCount: 2 }))).toEqual({
      text: "2 of 2 seeds match",
      ok: true,
    });
    expect(await readdir(work)).toEqual([]);
    expect(existsSync(saved)).toBe(false);
  });

  it("reports a failing seed with its saved and reduced inputs, the same way every time", async () => {
    const { setup, kept } = await workspace();
    const failing = setup({ seedStart: 2, seedCount: 2, reduceTests: 500 });
    const first = await runFuzz(failing);
    expect(first.ok).toBe(false);
    expect(first.text.split("\n")).toEqual([
      "MISMATCH seed 3: first difference at line 3",
      "  subject exit 0, oracle exit 0",
      `  subject stdout: ${JSON.stringify(FUZZ_BANG_3)}`,
      `  oracle stdout: ${JSON.stringify(FUZZ_UPPER_3)}`,
      `  input: ${kept("seed-3.txt")}`,
      `  reduced input: ${kept("seed-3.min.txt")}`,
      "1 of 2 seeds match",
    ]);
    expect(await content(kept("seed-3.txt"))).toBe(FUZZ_SEED_3);
    expect(await content(kept("seed-3.min.txt"))).toBe("boom\n");
    expect(await runFuzz(failing)).toEqual(first);
  }, 60_000);

  it("counts a generator that fails as a failing seed and goes on", async () => {
    const { argv, setup, saved } = await workspace();
    const failing = setup({ generator: argv("fails-on-2.mjs") });
    expect(await runFuzz(failing)).toEqual({
      text: "GENERATOR FAILED seed 2: exit 2\n2 of 3 seeds match",
      ok: false,
    });
    expect(existsSync(saved)).toBe(false);
  });

  it("prints the first five failures and counts every failing seed", async () => {
    const { argv, setup } = await workspace();
    const refusing = setup({
      generator: argv("refuses.mjs"),
      seedCount: 7,
      maxFailures: 7,
    });
    const result = await runFuzz(refusing);
    expect(result.ok).toBe(false);
    const refused = (seed: number) => `GENERATOR FAILED seed ${seed}: exit 1`;
    expect(result.text.split("\n")).toEqual([
      ...[1, 2, 3, 4, 5].map(refused),
      "0 of 7 seeds match",
    ]);
  });

  it("stops at the limit of failing seeds and says how many seeds did not run", async () => {
    const { setup, saved } = await workspace();
    const limited = setup({ seedStart: 3, seedCount: 6, maxFailures: 1 });
    const result = await runFuzz(limited);
    expect(result.ok).toBe(false);
    expect(result.text.split("\n").slice(-2)).toEqual([
      "0 of 1 seeds match",
      "stopped after 1 failing seed; 5 seeds did not run",
    ]);
    expect(await readdir(saved)).toEqual(["seed-3.txt"]);
  });

  it("stops at a subject that cannot start and prints no tally for a run without a seed", async () => {
    const { setup } = await workspace();
    const broken = setup({ subject: ["/nonexistent/tiny-compiler"] });
    const result = await runFuzz(broken);
    expect(result.ok).toBe(false);
    expect(result.text.split("\n")).toHaveLength(1);
    expect(result.text).toContain(
      "stopped at seed 1: cannot spawn the subject /nonexistent/tiny-compiler",
    );
  });

  it.skipIf(process.platform === "win32")(
    "stops at a generator that cannot start, after the tally of the seeds that ran",
    async () => {
      const { dir, setup } = await workspace();
      // The seed is part of the program's name, and only the program of seed 1 exists.
      const program = join(dir, "gen-1");
      const source = `#!${node}\nprocess.stdout.write("v = 1\\n");\n`;
      await writeFile(program, source);
      await chmod(program, 0o755);
      const generator = [join(dir, "gen-{seed}")];
      const result = await runFuzz(setup({ generator }));
      expect(result.ok).toBe(false);
      const lines = result.text.split("\n");
      const missing = join(dir, "gen-2");
      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe("1 of 1 seeds match");
      expect(lines[1]).toMatch(/^stopped at seed 2: /u);
      expect(lines[1]).toContain(`cannot spawn the generator ${missing}`);
    },
  );
});

describe("runFuzz on a run that proves nothing", () => {
  it("fails a run whose generator gives every seed the same input", async () => {
    const { argv, setup } = await workspace();
    const constant = setup({ generator: argv("same.mjs"), seedCount: 2 });
    expect(await runFuzz(constant)).toEqual({ text: SAME_INPUT, ok: false });
  });

  it("fails a run whose oracle takes no input", async () => {
    const { argv, setup } = await workspace();
    const silent = setup({
      subject: argv("refuses.mjs", "subject"),
      oracle: argv("refuses.mjs", "oracle"),
    });
    expect(await runFuzz(silent)).toEqual({ text: SILENT_ORACLE, ok: false });
  });

  it("prints why a setup cannot run, and runs nothing", async () => {
    const { setup, work } = await workspace();
    expect(await runFuzz(setup({ extension: "../x" }))).toEqual({
      text: 'the extension "../x" must be empty or like .c or .tar.gz',
      ok: false,
    });
    expect(existsSync(work)).toBe(false);
  });
});

/** Serve one in-process call of the command; `stdout` is what the command itself printed. */
const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-fuzz", { version: "0", sync: false });
  registerInventionFuzzCommand(cli, pino({ level: "silent" }));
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

describe("invention-fuzz", () => {
  it("prints N of N seeds match and exits 0 when every seed matches", async () => {
    const { flags, work, saved } = await workspace();
    const folders = ["--work-dir", work, "--save-dir", saved];
    const result = await serve([...flags, "--seeds", "2", ...folders]);
    expect(result.stdout).toBe("2 of 2 seeds match\n");
    expect(result.exitCode).toBe(0);
  });

  it("keeps its files under the current directory by default, and exits 1 on a failing seed", async () => {
    const { dir, flags } = await workspace();
    const regressions = join("corpus", "regressions");
    const before = process.cwd();
    process.chdir(dir);
    try {
      const result = await serve([
        ...flags,
        "--seed-start",
        "3",
        "--seeds",
        "1",
        "--reduce",
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout.split("\n").slice(4)).toEqual([
        `  input: ${join(regressions, "seed-3.txt")}`,
        `  reduced input: ${join(regressions, "seed-3.min.txt")}`,
        "0 of 1 seeds match",
        "",
      ]);
    } finally {
      process.chdir(before);
    }
    const saved = join(dir, regressions);
    expect(await content(join(saved, "seed-3.txt"))).toBe(FUZZ_SEED_3);
    expect(await content(join(saved, "seed-3.min.txt"))).toBe("boom\n");
    expect(await readdir(join(dir, ".ia", "fuzz"))).toEqual([]);
  }, 60_000);

  it("passes the extension, the folders and the limits of failures and reduction runs on", async () => {
    const { flags, work, saved, kept } = await workspace();
    const result = await serve([
      ...flags,
      "--seed-start",
      "3",
      "--seeds",
      "4",
      "--max-failures",
      "1",
      "--reduce",
      "--max-reduce-tests",
      "3",
      "--ext",
      ".c",
      "--timeout-ms",
      "20000",
      "--work-dir",
      work,
      "--save-dir",
      saved,
    ]);
    expect(result.exitCode).toBe(1);
    // Seed 3 fails and is the limit, so seeds 4 to 6 do not run.
    expect(result.stdout.trimEnd().split("\n").at(-1)).toBe(
      "stopped after 1 failing seed; 3 seeds did not run",
    );
    const files = await readdir(saved);
    expect(files.sort()).toEqual(["seed-3.c", "seed-3.min.c"]);
    // Three reduction runs: the input, the empty input, and the first half, which still fails.
    const half = "v0 = 3\nv1 = 4\nboom\n";
    expect(await content(kept("seed-3.min.c"))).toBe(half);
    expect(await readdir(work)).toEqual([]);
  }, 60_000);

  it("gives each input on stdin, and no path, with --stdin", async () => {
    const { argv, flags, work, saved } = await workspace();
    // Given a path and an empty stdin, this subject would print nothing and every seed would fail.
    const subject = JSON.stringify(argv("from-stdin.mjs"));
    const folders = ["--work-dir", work, "--save-dir", saved];
    const options = ["--subject", subject, "--stdin", "--seeds", "2"];
    const result = await serve([...flags, ...options, ...folders]);
    expect(result.stdout).toBe("2 of 2 seeds match\n");
    expect(result.exitCode).toBe(0);
  });

  it("prints why an argv option is not a JSON array of strings, and exits 1", async () => {
    const { flags } = await workspace();
    const result = await serve([...flags, "--generator", "node gen.mjs"]);
    const refusal = "--generator must be a JSON array of strings\n";
    expect(result.stdout).toBe(refusal);
    expect(result.exitCode).toBe(1);
  });

  it("refuses a seed count that is not a decimal number before anything runs", async () => {
    const { flags } = await workspace();
    const result = await serve([...flags, "--seeds", "0x10", "--json"]);
    const refusal: unknown = JSON.parse(result.served);
    expect(refusal).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
  });
});
