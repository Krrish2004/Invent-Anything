import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  buildSkew,
  type BuildStamp,
} from "../../domain/invention/inventionBuildStamp.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";

/** Probe port for the build gate: the sentence when the build on disk is not the one this process loaded. Absent means no gate. */
export interface InventionBuildSkewPorts {
  readonly buildSkew?: () => string | undefined;
}

/** What a caller does about the skew: reconnect or start again, then repeat the same call. */
const RECONNECT =
  "Reconnect the ia MCP server or start the command again, then repeat the same call.";

/** The refusal of `operation` under a rebuilt build, in the form the resource gate refuses with. */
const refuseAs = (operation: string, userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(operation, {
      userMessage,
      remediationAction: RECONNECT,
      conformsToInputContract: true,
    }),
  );

/**
 * The probe port bound at composition: `loaded` the stamp the process took when it composed
 * its service, `read` the stamp of the build on disk now, `startedAt` when the process
 * started. A read that throws counts as no stamp on disk, so the sentence says the compiled
 * files are missing or being rebuilt.
 */
export const buildSkewPort =
  (
    loaded: BuildStamp | null,
    read: () => BuildStamp | null,
    startedAt: Date,
  ): (() => string | undefined) =>
  () => {
    let found: BuildStamp | null = null;
    try {
      found = read();
    } catch {
      found = null;
    }
    return buildSkew(loaded, found, startedAt);
  };

/**
 * Run a call behind the build gate. With no port or no skew, `run`. With a skew and a call
 * that starts work (`starts: true`), the refusal comes before `run`: this process runs the
 * older build and the commands it starts would run the newer one. With a skew and a preview
 * (`starts: false`), the call runs as asked and the sentence joins the limitations of an ok
 * result, after the ones the result had.
 */
export const whenBuildMatches = async (
  ports: InventionBuildSkewPorts,
  call: { readonly operation: string; readonly starts: boolean },
  run: () => Promise<Result<InventionResult, AnalysisError>>,
): Promise<Result<InventionResult, AnalysisError>> => {
  const skew = ports.buildSkew?.();
  if (skew === undefined) return run();
  if (call.starts) return refuseAs(call.operation, skew);
  const result = await run();
  if (!result.ok) return result;
  const limitations = [...(result.value.limitations ?? []), skew];
  return ok({ ...result.value, limitations });
};

/**
 * For `ia invent`, before a round or a paid start: true when IA was rebuilt under this
 * process. The sentence is added to `tally.notStarted`, which ends the run cleanly, with its
 * result, its costs and this line in the limitations; a reconnect and a rerun continue.
 */
export const buildSkewStops = (
  ports: InventionBuildSkewPorts,
  tally: { notStarted?: string[] },
): boolean => {
  const skew = ports.buildSkew?.();
  if (skew === undefined) return false;
  tally.notStarted = [...(tally.notStarted ?? []), skew];
  return true;
};
