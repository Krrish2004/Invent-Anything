import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FuzzSetup } from "../../../src/cli/inventionFuzzRunner.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** What the test files of `invention-fuzz` share: the scripts every case runs and the folder they run in. */

/** The start of a script that reads its input: the file named last, or stdin when the script gets no argument. */
export const FUZZ_READ =
  'import { readFileSync } from "node:fs"; const text = readFileSync(process.argv.length > 2 ? process.argv.at(-1) : 0, "utf8");';

/**
 * The generator prints five lines that hold the seed, and for a seed that 3 divides also the line
 * `boom`. The oracle prints its input in upper case. So does the subject, but it has a planted
 * fault: it prints `BANG` where the oracle prints `BOOM`, so only a seed that 3 divides fails.
 */
const SCRIPTS = {
  "gen.mjs":
    'const seed = Number(process.argv.at(-1)); const lines = Array.from({ length: 5 }, (_, index) => "v" + index + " = " + (seed + index)); if (seed % 3 === 0) lines.splice(2, 0, "boom"); process.stdout.write(lines.join("\\n") + "\\n");',
  "oracle.mjs": `${FUZZ_READ} process.stdout.write(text.toUpperCase());`,
  "subject.mjs": `${FUZZ_READ} process.stdout.write(text.toUpperCase().replace("BOOM", "BANG"));`,
};

/** The input of seed 3. */
export const FUZZ_SEED_3 = "v0 = 3\nv1 = 4\nboom\nv2 = 5\nv3 = 6\nv4 = 7\n";
/** What the oracle prints for seed 3. */
export const FUZZ_UPPER_3 = FUZZ_SEED_3.toUpperCase();
/** What the subject prints for seed 3. */
export const FUZZ_BANG_3 = FUZZ_UPPER_3.replace("BOOM", "BANG");

/**
 * A temporary folder that holds the three scripts and the `extra` ones (file name to source).
 * `argv` is the command that runs one of them with node, `setup` a run of seeds 1 to 3 whose work
 * folder (`work`) and save folder (`saved`) are inside the folder, and `kept` a path in the save folder.
 */
export const fuzzWorkspace = async <Extra extends string>(
  prefix: string,
  extra: Record<Extra, string>,
) => {
  const dir = await createTestTempDirectory(prefix);
  const all: Record<string, string> = { ...SCRIPTS, ...extra };
  for (const [name, body] of Object.entries(all))
    await writeFile(join(dir, name), body);
  const argv = (script: keyof typeof SCRIPTS | Extra, ...words: string[]) => [
    process.execPath,
    join(dir, script),
    ...words,
  ];
  const work = join(dir, "work");
  const saved = join(dir, "saved");
  const kept = (name: string): string => join(saved, name);
  const setup = (over: Partial<FuzzSetup> = {}): FuzzSetup => ({
    generator: argv("gen.mjs"),
    subject: argv("subject.mjs"),
    oracle: argv("oracle.mjs"),
    seedStart: 1,
    seedCount: 3,
    stdin: false,
    timeoutMs: 20_000,
    extension: ".txt",
    workDir: work,
    saveDir: saved,
    reduceTests: 0,
    maxFailures: 5,
    ...over,
  });
  return { dir, argv, work, saved, kept, setup };
};
