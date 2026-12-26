import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { runSuite } from "../../../src/cli/inventionDiffSuite.js";
import type { DiffPlan } from "../../../src/domain/invention/inventionDiffPlan.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** What the test files of the suite runner of `invention-diff` share: the programs every case runs, the folder they run in and the plans. */

/** The start of a program that reads its input: the corpus file named last. */
const READ =
  'import { readFileSync, writeFileSync } from "node:fs"; const text = readFileSync(process.argv.at(-1), "utf8");';

/**
 * `upper.mjs` prints its input in upper case and exits with the code that a line `exit <n>` of the
 * input names (0 without one). `same.mjs` prints its input as it is. `marked.mjs` first writes the
 * file named first, so that a test can see whether it ran, then prints like `upper.mjs`.
 * `counted.mjs` adds one `x` to the end of the file named first on each run, so that a test can
 * count its runs, then prints its input as it is.
 * `late.mjs` prints nothing and writes the file named first after a moment.
 */
const SCRIPTS = {
  "upper.mjs": `${READ} process.stdout.write(text.toUpperCase()); process.exitCode = Number(/exit (\\d+)/u.exec(text)?.[1] ?? 0);`,
  "same.mjs": `${READ} process.stdout.write(text);`,
  "marked.mjs": `${READ} writeFileSync(process.argv[2], "ran"); process.stdout.write(text.toUpperCase());`,
  "counted.mjs": `${READ} writeFileSync(process.argv[2], "x", { flag: "a" }); process.stdout.write(text);`,
  "late.mjs":
    'import { writeFileSync } from "node:fs"; setTimeout(() => writeFileSync(process.argv[2], "done"), 300);',
};

/** A golden corpus of three cases: `upper.mjs` prints what each expected file holds. */
export const THREE_CASES = {
  "corpus/a.src": "case a\n",
  "corpus/a.src.expected": "CASE A\n",
  "corpus/b.src": "case b\n",
  "corpus/b.src.expected": "CASE B\n",
  "corpus/c.src": "case c\n",
  "corpus/c.src.expected": "CASE C\n",
};

/** The second of the three cases, as the glob gives its path. */
export const CASE_B = join("corpus", "b.src");

/** A subject that writes the file `ran` into the folder before it prints, so that a test can see that no case ran. */
export const MARKED_SUBJECT = [process.execPath, "marked.mjs", "ran"];

/** A new temporary folder that holds the programs and the given files, each by its path inside the folder. */
export const suiteFolder = async (
  files: Record<string, string>,
): Promise<string> => {
  const dir = await createTestTempDirectory("rea-diff-suite-");
  for (const [path, text] of Object.entries({ ...SCRIPTS, ...files })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
};

/** Run a suite with `dir` as the current directory, as the command runs it. */
export const suiteIn = async (
  dir: string,
  plan: DiffPlan,
  corpus: string,
): Promise<{ text: string; ok: boolean }> => {
  const before = process.cwd();
  process.chdir(dir);
  try {
    return await runSuite(plan, corpus);
  } finally {
    process.chdir(before);
  }
};

const SHARED = {
  subject: [process.execPath, "upper.mjs"],
  stdin: false,
  timeoutMs: 10_000,
  summary: false,
};

/** A golden-mode plan: `upper.mjs` against the files that end in `.expected`. */
export const goldenPlan = (over: Partial<DiffPlan> = {}): DiffPlan => ({
  ...SHARED,
  expectedExt: ".expected",
  ...over,
});

/** An oracle plan: `upper.mjs` against `same.mjs`, so a case matches when it holds no lower-case letter. */
export const oraclePlan = (over: Partial<DiffPlan> = {}): DiffPlan => ({
  ...SHARED,
  oracle: [process.execPath, "same.mjs"],
  ...over,
});
