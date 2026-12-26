import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionCostHistory } from "../../domain/invention/inventionCostHistory.js";
import {
  smallDepthFor,
  type SmallDepth,
} from "../../domain/invention/inventionSmallDepth.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionPlannerPreset } from "./InventionBuilderPresetPorts.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { PlanSite } from "./InventionPlanNode.js";
import type { InventionWorkspaceConfig } from "./InventionServiceSupport.js";
import { DEFAULT_PLANNER_MODEL as DEFAULT_MODEL } from "../../domain/invention/inventionModels.js";

const OPERATION = "plan_invention";

type Planner = NonNullable<InventionWorkspaceConfig["planner"]>;
type PresetProbe = Pick<InventionBuildProbe, "plannerPreset">;

const refuse = (userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, {
      userMessage,
      conformsToInputContract: true,
    }),
  );

/** The planner's command: an explicit command wins, else the preset the probe expands (with the run cap when set). */
export const plannerCommand = (
  probe: PresetProbe,
  planner: Planner,
): Result<readonly string[], AnalysisError> => {
  if (planner.command !== undefined) return ok(planner.command);
  const preset: InventionPlannerPreset | undefined = planner.preset;
  const model = planner.model ?? DEFAULT_MODEL;
  const expanded =
    preset === undefined
      ? undefined
      : planner.max_run_usd === undefined
        ? probe.plannerPreset?.(preset, model)
        : probe.plannerPreset?.(preset, model, planner.max_run_usd);
  if (expanded !== undefined) return ok(expanded);
  return refuse(
    preset === undefined
      ? "The planner has no command; declare command or preset in .ia/config.json."
      : `This probe cannot expand the planner preset "${preset}".`,
  );
};

/**
 * What a preset planner records and routes by: the normal model, and the small-model route
 * (command, model, depth) when `small_model` is set. An explicit command has neither. The depth
 * follows the small model's record in `history`, when there is one, and `depth` says why.
 */
export const plannerRoute = (
  probe: PresetProbe,
  planner: Planner,
  history?: InventionCostHistory,
): Pick<PlanSite, "model" | "small"> & { readonly depth?: SmallDepth } => {
  const { small_model: smallModel } = planner;
  if (planner.command !== undefined) return {};
  const model = planner.model ?? DEFAULT_MODEL;
  if (smallModel === undefined) return { model };
  const small = plannerCommand(probe, { ...planner, model: smallModel });
  if (!small.ok) return { model };
  const depth = smallDepthFor(planner.small_depth, history, smallModel);
  return {
    model,
    small: { command: small.value, model: smallModel, depth: depth.depth },
    depth,
  };
};
