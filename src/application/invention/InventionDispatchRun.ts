import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { cut, messageOf, type RunResult } from "./InventionRunStart.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { InventionWorkspaceConfig } from "./InventionServiceSupport.js";
import { DEFAULT_BUILDER_MODEL } from "../../domain/invention/inventionModels.js";

const OPERATION = "dispatch_invention";
export const DEFAULT_MODEL = DEFAULT_BUILDER_MODEL;

type Builder = NonNullable<InventionWorkspaceConfig["builder"]>;

/** What one builder run came to: why it failed (null when it passed) and where its log went. */
export interface BuilderRun {
  readonly failed: string | null;
  readonly log?: string;
  /** The text written to the log. */
  readonly text?: string;
  /** The run itself, for deciding whether the builder could start. */
  readonly result: RunResult;
}

/** Which attempt of which leaf is running, in which workspace. */
export interface RunSite {
  readonly workspace: string;
  readonly node_id: string;
  readonly attempt: number;
}

export { messageOf };

/**
 * The builder's command: an explicit command wins (model routing never applies to it), else the
 * preset the probe expands with `model`, defaulting to the builder's model.
 */
export const builderCommand = (
  probe: Pick<InventionBuildProbe, "builderPreset">,
  builder: Builder,
  model?: string,
): Result<readonly string[], AnalysisError> => {
  if (builder.command !== undefined) return ok(builder.command);
  const expanded =
    builder.preset === undefined
      ? undefined
      : builder.max_run_usd === undefined
        ? probe.builderPreset?.(
            builder.preset,
            model ?? builder.model ?? DEFAULT_MODEL,
          )
        : probe.builderPreset?.(
            builder.preset,
            model ?? builder.model ?? DEFAULT_MODEL,
            builder.max_run_usd,
          );
  if (expanded !== undefined) return ok(expanded);
  return err(
    new AnalysisInputError(OPERATION, {
      userMessage:
        builder.preset === undefined
          ? "The builder has no command; declare command or preset in .ia/config.json."
          : `This probe cannot expand the builder preset "${builder.preset}".`,
      conformsToInputContract: true,
    }),
  );
};

const verdictOf = (run: RunResult): string | null => {
  if (!run.ok) return `Builder could not run: ${messageOf(run.error)}`;
  const { exit_code, timed_out, output_tail } = run.value;
  const tail = cut(output_tail);
  if (timed_out) return `Builder timed out.\n${tail}`.trimEnd();
  if (exit_code === 0) return null;
  return `Builder exited with ${exit_code}.\n${tail}`.trimEnd();
};

/** Run the builder once on the brief file and keep its output as the attempt's log. */
export const runBuilder = async (
  context: InventionServiceContext,
  site: RunSite,
  run: {
    readonly command: readonly string[];
    readonly briefPath: string;
    readonly timeoutMs: number;
  },
  signal?: AbortSignal,
): Promise<BuilderRun> => {
  const result = await context.probe.runTest(
    site.workspace,
    [...run.command, run.briefPath],
    run.timeoutMs,
    signal,
  );
  const failed = verdictOf(result);
  const text = result.ok ? result.value.output_tail : (failed ?? "");
  const logged = await context.store.writeBuildLog?.(
    site.workspace,
    { nodeId: site.node_id, attempt: site.attempt, text },
    OPERATION,
  );
  return {
    failed,
    text,
    result,
    ...(logged?.ok === true && { log: logged.value }),
  };
};
