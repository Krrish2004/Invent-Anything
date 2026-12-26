import { devNull } from "node:os";

import {
  bisectArgv,
  bisectItem,
  bisectVerdict,
  type BisectProbe,
  type BisectVerdict,
} from "../domain/invention/inventionBisect.js";
import { compareRuns } from "../domain/invention/inventionDiff.js";
import { err, ok, type Result } from "../domain/result.js";
import { DiffSpawnError, runDiffCommand } from "./inventionDiffRunner.js";
import type { BisectSetup } from "./inventionBisectRunner.js";

/** How `invention-bisect` runs one point: the test command, the subject against one oracle run, and the describe command. */

/**
 * The test-mode probe: the test command at one point, run the way the generator of
 * `invention-fuzz` borrows the runner (an empty stdin and no file argument); its exit code
 * is the verdict.
 */
const testProbe =
  (
    test: readonly string[],
    setup: BisectSetup,
    items: readonly string[] | null,
  ): BisectProbe =>
  async (point: number): Promise<BisectVerdict> => {
    const run = await runDiffCommand({
      argv: bisectArgv(test, point, bisectItem(items, point)),
      role: "subject",
      file: devNull,
      stdin: true,
      timeoutMs: setup.timeoutMs,
    });
    return bisectVerdict(run, setup.skipStatus);
  };

const DESCRIBE_LIMIT = 4000;

/** The describe lines of a run: each line of its stdout, trimmed and cut, with `describe: ` before it. */
const describeOutputLines = (stdout: string): string[] =>
  stdout
    .split("\n")
    .map((line) => line.trimEnd().slice(0, DESCRIBE_LIMIT))
    .filter((line) => line !== "")
    .map((line) => `describe: ${line}`);

/**
 * The describe command, run once at the found point like a test-mode probe. Each line of its
 * stdout stands above the last line of the report; one line stands in their place when it
 * cannot start or times out. The verdict of the search does not change.
 */
export const runDescribe = async (
  setup: BisectSetup,
  items: readonly string[] | null,
  point: number,
): Promise<string[]> => {
  const describe = setup.describe;
  if (describe === null) return [];
  try {
    const run = await runDiffCommand({
      argv: bisectArgv(describe, point, bisectItem(items, point)),
      role: "subject",
      file: devNull,
      stdin: true,
      timeoutMs: setup.timeoutMs,
    });
    if (run.timedOut) return ["describe: timed out"];
    return describeOutputLines(run.stdout);
  } catch (cause) {
    if (cause instanceof DiffSpawnError)
      return [
        `describe: ${cause.message.replace("the subject", "the describe command")}`,
      ];
    throw cause;
  }
};

/**
 * The probe of a setup `bisectSetupProblem` accepted: the test command at each point in the
 * test mode; in the differential mode one oracle run on the file first, then the subject at
 * each point, good when it matches that run and bad else. An error when the oracle timed
 * out: there is then nothing to compare with.
 */
export const probeOf = async (
  setup: BisectSetup,
  items: readonly string[] | null,
): Promise<Result<BisectProbe, string>> => {
  const { test, subject, oracle, file } = setup;
  if (test !== null) return ok(testProbe(test, setup, items));
  if (subject === null || oracle === null || file === null)
    return err("--subject needs --oracle and --file");
  const reference = await runDiffCommand({
    argv: oracle,
    role: "oracle",
    file,
    stdin: setup.stdin,
    timeoutMs: setup.timeoutMs,
  });
  if (reference.timedOut)
    return err(
      `the oracle timed out on ${file}, so there is nothing to compare with`,
    );
  return ok(async (point: number): Promise<BisectVerdict> => {
    const run = await runDiffCommand({
      argv: bisectArgv(subject, point, bisectItem(items, point)),
      role: "subject",
      file,
      stdin: setup.stdin,
      timeoutMs: setup.timeoutMs,
    });
    return compareRuns(run, reference) === null ? "good" : "bad";
  });
};
