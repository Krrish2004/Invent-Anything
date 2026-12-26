import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DiffSpawnError } from "../../../src/cli/inventionDiffRunner.js";
import {
  fuzzSeed,
  fuzzSetupSeeds,
  type FuzzSetup,
} from "../../../src/cli/inventionFuzzRunner.js";
import {
  FUZZ_BANG_3,
  FUZZ_READ,
  FUZZ_SEED_3,
  FUZZ_UPPER_3,
  fuzzWorkspace,
} from "./inventionFuzzWorkspace.js";

/**
 * The scripts of these cases alone. The first two are subjects whose planted fault only an input
 * with `boom` shows; `flaky.mjs` is a subject that is wrong only the first time it runs, and
 * `counts.mjs` one that reads stdin alone and prints how many arguments it got before its input.
 * The last three are generators: one prints its first argument, two give no input.
 */
const EXTRA = {
  "exits.mjs": `${FUZZ_READ} process.stdout.write(text.toUpperCase()); if (text.includes("boom")) process.exitCode = 3;`,
  "hangs.mjs": `${FUZZ_READ} if (text.includes("boom")) setTimeout(() => {}, 60000); else process.stdout.write(text.toUpperCase());`,
  "flaky.mjs": `${FUZZ_READ} import { existsSync, writeFileSync } from "node:fs"; const first = !existsSync(process.argv[2]); writeFileSync(process.argv[2], ""); process.stdout.write(first ? "wrong" : text.toUpperCase());`,
  "counts.mjs":
    'import { readFileSync } from "node:fs"; process.stdout.write(process.argv.length + ":" + readFileSync(0, "utf8"));',
  "token.mjs": 'process.stdout.write(process.argv[2] + "\\n");',
  "fails.mjs": "process.exit(2);",
  "silent.mjs": "",
};

const SEED_1 = "v0 = 1\nv1 = 2\nv2 = 3\nv3 = 4\nv4 = 5\n";
const NOT_REPEATED =
  "seed 1 did not fail the same way on a second run, so it was not reduced";
const TIMED_OUT = "seed 3 timed out, so it was not reduced";

const ran = (code: number, stdout: string) => ({
  code,
  stdout,
  timedOut: false,
});
const content = (path: string): Promise<string> => readFile(path, "utf8");
const workspace = () => fuzzWorkspace("rea-fuzz-runner-", EXTRA);

describe("fuzzSeed", () => {
  it("gives a matching seed no failure and deletes its work file", async () => {
    const { setup, work, saved } = await workspace();
    expect(await fuzzSeed(setup(), 1)).toEqual({
      failure: null,
      note: null,
      input: SEED_1,
      live: true,
    });
    expect(await readdir(work)).toEqual([]);
    expect(existsSync(saved)).toBe(false);
  });

  it("saves the input of a failing seed and names the saved file", async () => {
    const { setup, work, saved, kept } = await workspace();
    expect(await fuzzSeed(setup(), 3)).toEqual({
      failure: {
        outcome: {
          kind: "output",
          seed: 3,
          reason: "first difference at line 3",
          subject: ran(0, FUZZ_BANG_3),
          oracle: ran(0, FUZZ_UPPER_3),
        },
        input: kept("seed-3.txt"),
      },
      note: null,
      input: FUZZ_SEED_3,
      live: true,
    });
    expect(await content(kept("seed-3.txt"))).toBe(FUZZ_SEED_3);
    expect(await readdir(saved)).toEqual(["seed-3.txt"]);
    expect(await readdir(work)).toEqual([]);
  });

  it("counts a difference of the exit code alone", async () => {
    const { argv, setup } = await workspace();
    const result = await fuzzSeed(setup({ subject: argv("exits.mjs") }), 3);
    expect(result.failure?.outcome).toEqual({
      kind: "exit",
      seed: 3,
      reason: "exit codes differ",
      subject: ran(3, FUZZ_UPPER_3),
      oracle: ran(0, FUZZ_UPPER_3),
    });
  });

  it("gives the input on stdin, and no path, when stdin is asked for", async () => {
    const { argv, setup } = await workspace();
    const counting = setup({ stdin: true, subject: argv("counts.mjs") });
    const result = await fuzzSeed(counting, 1);
    // Two arguments are node and the script: with the path of the input there would be three.
    expect(result.failure?.outcome).toMatchObject({
      subject: ran(0, `2:${SEED_1}`),
      oracle: ran(0, SEED_1.toUpperCase()),
    });
  });

  it("puts the seed where {seed} stands in the generator's arguments", async () => {
    const { argv, setup } = await workspace();
    const generator = argv("token.mjs", "id-{seed}");
    expect(await fuzzSeed(setup({ generator }), 7)).toEqual({
      failure: null,
      note: null,
      input: "id-7\n",
      live: true,
    });
  });

  it("makes a generator that gives no input the failure of its seed", async () => {
    const { argv, setup, saved } = await workspace();
    const failing = setup({ generator: argv("fails.mjs") });
    expect(await fuzzSeed(failing, 4)).toEqual({
      failure: { outcome: { kind: "generator", seed: 4, reason: "exit 2" } },
      note: null,
      input: null,
      live: false,
    });
    const silent = setup({ generator: argv("silent.mjs") });
    expect((await fuzzSeed(silent, 5)).failure).toEqual({
      outcome: { kind: "generator", seed: 5, reason: "no output" },
    });
    expect(existsSync(saved)).toBe(false);
  });

  it("rejects when the subject cannot start, and still deletes the work file", async () => {
    const { setup, work } = await workspace();
    const broken = setup({ subject: ["/nonexistent/tiny-compiler"] });
    await expect(fuzzSeed(broken, 1)).rejects.toThrow(
      "cannot spawn the subject /nonexistent/tiny-compiler",
    );
    expect(await readdir(work)).toEqual([]);
  });

  it("names the generator in the error when the generator cannot start", async () => {
    const { setup } = await workspace();
    const broken = setup({ generator: ["/nonexistent/tiny-generator"] });
    await expect(fuzzSeed(broken, 1)).rejects.toThrow(DiffSpawnError);
    await expect(fuzzSeed(broken, 1)).rejects.toThrow(
      "cannot spawn the generator /nonexistent/tiny-generator",
    );
  });
});

describe("fuzzSeed with reduction", () => {
  it("saves the smallest input that still fails beside the saved input", async () => {
    const { setup, work, kept } = await workspace();
    const result = await fuzzSeed(setup({ reduceTests: 500 }), 3);
    expect(result.failure).toMatchObject({
      input: kept("seed-3.txt"),
      reduced: kept("seed-3.min.txt"),
    });
    expect(result.note).toBeNull();
    expect(await content(kept("seed-3.txt"))).toBe(FUZZ_SEED_3);
    expect(await content(kept("seed-3.min.txt"))).toBe("boom\n");
    expect(await readdir(work)).toEqual([]);
  }, 60_000);

  it("reduces a failure of the exit code while the exit codes still differ", async () => {
    const { argv, setup, kept } = await workspace();
    const exits = setup({ subject: argv("exits.mjs"), reduceTests: 500 });
    const result = await fuzzSeed(exits, 3);
    expect(result.failure?.outcome).toMatchObject({ kind: "exit" });
    expect(await content(kept("seed-3.min.txt"))).toBe("boom\n");
  }, 60_000);

  it("stops at its limit of runs and saves the smallest input so far", async () => {
    const { setup, kept } = await workspace();
    // Run 1 is the input, run 2 the empty input and run 3 the first half, which still fails.
    await fuzzSeed(setup({ reduceTests: 3 }), 3);
    const half = "v0 = 3\nv1 = 4\nboom\n";
    expect(await content(kept("seed-3.min.txt"))).toBe(half);
  });

  it("saves no reduced input when the limit leaves no run for a smaller one", async () => {
    const { setup, saved } = await workspace();
    const result = await fuzzSeed(setup({ reduceTests: 1 }), 3);
    expect(result.failure).not.toHaveProperty("reduced");
    expect(result.note).toBeNull();
    expect(await readdir(saved)).toEqual(["seed-3.txt"]);
  });

  it("saves a seed that times out, does not reduce it and says so", async () => {
    const { argv, setup, saved } = await workspace();
    const hangs = { subject: argv("hangs.mjs"), timeoutMs: 3000 };
    const result = await fuzzSeed(setup({ ...hangs, reduceTests: 500 }), 3);
    expect(result.failure?.outcome).toMatchObject({
      kind: "timeout",
      reason: "timed out",
    });
    expect(result.failure).not.toHaveProperty("reduced");
    expect(result.note).toBe(TIMED_OUT);
    expect(await readdir(saved)).toEqual(["seed-3.txt"]);
    // With reduction off, nothing was left out and there is nothing to say.
    expect((await fuzzSeed(setup(hangs), 3)).note).toBeNull();
  }, 60_000);

  it("says so when a failure does not repeat, and reduces nothing", async () => {
    const { dir, argv, setup, saved } = await workspace();
    const subject = argv("flaky.mjs", join(dir, "ran-once"));
    const result = await fuzzSeed(setup({ subject, reduceTests: 500 }), 1);
    expect(result.failure?.outcome).toMatchObject({ kind: "output", seed: 1 });
    expect(result.note).toBe(NOT_REPEATED);
    expect(await readdir(saved)).toEqual(["seed-1.txt"]);
  });
});

describe("fuzzSetupSeeds", () => {
  it("gives the seeds of a setup that can run", async () => {
    const { setup } = await workspace();
    const seeds = fuzzSetupSeeds(setup({ seedStart: 7, seedCount: 3 }));
    expect(seeds).toEqual({ ok: true, value: [7, 8, 9] });
  });

  it("refuses a setup that cannot run, or whose run could not fail", async () => {
    const { dir, argv, setup } = await workspace();
    const refusal = (over: Partial<FuzzSetup>): string => {
      const seeds = fuzzSetupSeeds(setup(over));
      return seeds.ok ? "accepted" : seeds.error;
    };
    expect(refusal({})).toBe("accepted");
    expect(refusal({ extension: "../x" })).toContain("the extension");
    expect(refusal({ oracle: argv("subject.mjs") })).toBe(
      "--subject and --oracle are the same command",
    );
    const sameFolder = "--work-dir and --save-dir are the same folder";
    expect(refusal({ saveDir: join(dir, "work") })).toBe(sameFolder);
    const roundabout = `${join(dir, "saved")}/../work`;
    expect(refusal({ saveDir: roundabout })).toBe(sameFolder);
    expect(refusal({ seedCount: 0 })).toContain("seed count");
    expect(refusal({ seedStart: -1 })).toContain("start seed");
  });
});
