import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import {
  compareRuns,
  formatDiffReport,
  type DiffMismatch,
} from "../domain/invention/inventionDiff.js";
import {
  diffPlanOf,
  isPlainDiff,
  parseDiffArgv,
} from "../domain/invention/inventionDiffPlan.js";
import { runDiffCommand } from "./inventionDiffRunner.js";
import {
  MAX_CORPUS_FILES,
  corpusFiles,
  runSuite,
} from "./inventionDiffSuite.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const DEFAULT_TIMEOUT_MS = 10_000;

// The corpus rules are written once, beside the suite runner, which imports nothing from this file.
export { MAX_CORPUS_FILES, corpusFiles };

/** Parse a `--subject`/`--oracle` value: a JSON array of 1..32 argv strings. */
export const parseArgv = (name: string, text: string): readonly string[] => {
  const argv = parseDiffArgv(name, text);
  if (!argv.ok) throw new Error(argv.error);
  return argv.value;
};

interface DiffSetup {
  readonly subject: readonly string[];
  readonly oracle: readonly string[];
  readonly stdin: boolean;
  readonly timeoutMs: number;
}

const diffOne = async (
  setup: DiffSetup,
  file: string,
): Promise<DiffMismatch | null> => {
  const base = { file, stdin: setup.stdin, timeoutMs: setup.timeoutMs };
  const [subject, oracle] = await Promise.all([
    runDiffCommand({ ...base, argv: setup.subject, role: "subject" }),
    runDiffCommand({ ...base, argv: setup.oracle, role: "oracle" }),
  ]);
  const reason = compareRuns(subject, oracle);
  return reason === null ? null : { file, reason, subject, oracle };
};

/** Run every corpus file; the text to print and whether all cases matched. */
export const runDiff = async (
  setup: DiffSetup,
  corpus: string,
): Promise<{ text: string; ok: boolean }> => {
  const files = await corpusFiles(corpus);
  if (files.length === 0)
    return { text: `the corpus ${corpus} matched no file`, ok: false };
  if (files.length > MAX_CORPUS_FILES)
    return {
      text: `the corpus ${corpus} matched ${files.length} files; the limit is ${MAX_CORPUS_FILES}`,
      ok: false,
    };
  const mismatches: DiffMismatch[] = [];
  for (const file of files) {
    const mismatch = await diffOne(setup, file);
    if (mismatch !== null) mismatches.push(mismatch);
  }
  if (mismatches.length === 0)
    return { text: `${files.length} of ${files.length} cases match`, ok: true };
  return { text: formatDiffReport(mismatches, files.length), ok: false };
};

/** Register `invention-diff`, a CLI-only differential test runner: a subject against an oracle, or against expected files, over a corpus. */
export const registerInventionDiffCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionDiff, {
    description:
      'Differential test runner. Usage: invention-diff --subject \'["node","dist/compile.mjs"]\' (--oracle \'["node","oracle.mjs"]\' | --expected-ext .expected) --corpus "corpus/*.txt" [--stdin] [--timeout-ms 10000] [--expected-failures known-failures.txt] [--manifest suite/SHA256SUMS] [--summary] [--stages \'[{"name":"parse","argv":["node","bin/parse.mjs"]}]\']. Runs the subject and the oracle (JSON arrays of argv strings, no shell) on each corpus file (path appended as the last argument, or the file content on stdin with --stdin), compares exit codes and stdout (trailing whitespace at the end ignored), prints "N of N cases match" and exits 0, or prints up to 5 mismatches and exits 1. A corpus that matches no file, or a command that cannot be spawned, is a failure. Golden mode (--expected-ext in place of --oracle) runs the subject alone: the expected stdout of a corpus file X is the file X plus the suffix, and the expected exit code is 0, or the number in X.exit; files with the suffix or ending in .exit are not cases, and a missing expected file fails the run before any case runs. --expected-failures names a file with one "<path>: <reason>" per line: a listed case that fails is counted and does not fail the run, while a listed case that matches, or a listed path that is no case, fails the run. --manifest names the output of sha256sum, with paths relative to its folder: every listed file must be unchanged and every file used must be listed, else no case runs. --summary prints one line per directory of the corpus before the last line. --stages takes a JSON array of objects with name and argv in pipeline order; a failing case then names the first stage whose output differs from the reference. With any of these options, a failing case after the fifth is named in a line that starts with FAILED. A run that prints more than 8 MiB of stdout is stopped and counted as timed out.',
    options: z.object({
      subject: z.string().min(1).describe("Subject argv as a JSON array"),
      oracle: z
        .string()
        .min(1)
        .optional()
        .describe("Oracle argv as a JSON array; give it or --expected-ext"),
      expectedExt: z
        .string()
        .min(1)
        .max(64)
        .optional()
        .describe(
          "Golden mode: suffix of each expected stdout file, such as .expected",
        ),
      corpus: z
        .string()
        .min(1)
        .max(4096)
        .describe("Glob of corpus files, relative to the current directory"),
      stdin: z
        .boolean()
        .default(false)
        .describe("Give each file's content on stdin, no path argument"),
      // Decimal digits only, like every numeric CLI input (no 0x10 or 1e3).
      timeoutMs: cliDecimalField(
        z.number().int().min(1).max(3_600_000).default(DEFAULT_TIMEOUT_MS),
      ).describe("Per-run timeout in milliseconds (default 10000)"),
      expectedFailures: z
        .string()
        .min(1)
        .max(1024)
        .optional()
        .describe(
          "A file that lists the cases known to fail, one <path>: <reason> per line",
        ),
      manifest: z
        .string()
        .min(1)
        .max(1024)
        .optional()
        .describe(
          "A sha256sum manifest of the suite; every listed file must be unchanged and every file used must be listed",
        ),
      summary: z
        .boolean()
        .default(false)
        .describe("Print one line per directory before the tally"),
      stages: z
        .string()
        .min(1)
        .max(16_384)
        .optional()
        .describe(
          "Stages in pipeline order as a JSON array of objects with a name and an argv",
        ),
    }),
    run: ({ options }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionDiff, async () => {
        const outcome = await (async () => {
          try {
            const plan = diffPlanOf(options);
            if (!plan.ok) return { text: plan.error, ok: false };
            return isPlainDiff(plan.value)
              ? await runDiff(plan.value, options.corpus)
              : await runSuite(plan.value, options.corpus);
          } catch (error) {
            if (error instanceof Error)
              return { text: error.message, ok: false };
            throw error;
          }
        })();
        process.stdout.write(`${outcome.text}\n`);
        if (!outcome.ok) process.exitCode ||= 1;
      }),
  });
};
