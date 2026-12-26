import type { InventionBuildOutcome } from "../../domain/invention/inventionBuild.js";
import { sumBuildLoc } from "../../domain/invention/inventionBuildFileRules.js";
import type { InventionBuildFile } from "../../domain/invention/inventionLedger.js";
import type {
  InventionBuildReport,
  InventionTestRun,
} from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import { cut } from "./InventionRunStart.js";

/** The build outcome to record and the report to return to the agent. */
export interface InventionBuildVerification {
  readonly outcome: InventionBuildOutcome;
  readonly report: InventionBuildReport;
}

/** A test must exit successfully within its time limit. */
export const testPassed = (run: InventionTestRun): boolean =>
  run.exit_code === 0 && !run.timed_out;

/** A stub check or repair needs a completed command to establish red. */
export const completedTestExit = (
  run: InventionTestRun,
): Result<number, string> => {
  if (run.timed_out)
    return err(`The test run timed out.\n${cut(run.output_tail)}`.trimEnd());
  if (run.exit_code === null) return err("The test run had no exit code.");
  return ok(run.exit_code);
};

/** Turn measured files and a test run into the recorded outcome and the agent report. */
export const buildVerdict = (input: {
  readonly files: readonly InventionBuildFile[];
  readonly test_files: readonly InventionBuildFile[];
  readonly test_command: readonly string[];
  readonly run: InventionTestRun;
}): InventionBuildVerification => {
  const { files, test_files, test_command, run } = input;
  const passed = testPassed(run);
  return {
    outcome: {
      passed,
      files,
      test_files,
      test_command,
      exit_code: run.exit_code,
      duration_ms: run.duration_ms,
      ...(run.batched === true && { batched: true as const }),
    },
    report: { ...run, passed, loc: sumBuildLoc(files) },
  };
};
