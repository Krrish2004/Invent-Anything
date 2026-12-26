import {
  compareRuns,
  type DiffRun,
} from "../domain/invention/inventionDiff.js";
import {
  stageLine,
  type StageResult,
  type StageSpec,
} from "../domain/invention/inventionDiffStages.js";
import { runDiffCommand } from "./inventionDiffRunner.js";

/** Stage attribution for `invention-diff`: the stages of a failing case run one after another, each compared with the reference of the case. */

/** The failing case: its input file, how the input is given and the time limit of one run. */
interface StageCase {
  readonly file: string;
  readonly stdin: boolean;
  readonly timeoutMs: number;
}

const REFERENCE_TIMED_OUT =
  "  no stage was compared; the reference run timed out";

/** Why a stage differs from the reference, or null when it matches. A stage that cannot be run differs. */
const stageReason = async (
  stage: StageSpec,
  run: StageCase,
  reference: DiffRun,
): Promise<string | null> => {
  try {
    const stageRun = await runDiffCommand({
      argv: stage.argv,
      role: "subject",
      file: run.file,
      stdin: run.stdin,
      timeoutMs: run.timeoutMs,
    });
    return compareRuns(stageRun, reference);
  } catch (cause) {
    // Any failure to run is the answer for this stage (a program that cannot start, an input that cannot be read).
    const message = cause instanceof Error ? cause.message : String(cause);
    return `cannot run: ${message}`;
  }
};

/**
 * The stage line of one failing case. The stages run in pipeline order on the case's input, each
 * compared with the same reference (the oracle's run, or the run the expected files describe). It
 * stops at the first stage that differs, so the later ones are not run. It never rejects: a stage
 * that cannot be run counts as differing, with the reason `cannot run: <message>`. When the
 * reference itself timed out there is nothing to compare with, and no stage is run.
 */
export const attributeStage = async (
  stages: readonly StageSpec[],
  run: StageCase,
  reference: DiffRun,
): Promise<string> => {
  if (reference.timedOut) return REFERENCE_TIMED_OUT;
  const results: StageResult[] = [];
  for (const stage of stages) {
    const reason = await stageReason(stage, run, reference);
    results.push({ name: stage.name, reason });
    if (reason !== null) break;
  }
  return stageLine(results);
};
