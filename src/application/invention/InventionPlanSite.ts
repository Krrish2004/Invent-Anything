import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { kernelBriefFactsOf } from "../../domain/invention/inventionKernelConventions.js";
import type { Result } from "../../domain/result.js";
import { ok } from "../../domain/result.js";
import { smallLocOf } from "./InventionDispatchModel.js";
import type { Builder } from "./InventionDispatchTypes.js";
import { loadCosts } from "./InventionInventCosts.js";
import type { PlanSite } from "./InventionPlanNode.js";
import { plannerCommand, plannerRoute } from "./InventionPlannerCommand.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { referencesOf } from "./InventionReferences.js";
import { routedBuilder } from "./InventionSmallLocRouting.js";
import type { InventionWorkspaceConfig } from "./InventionServiceSupport.js";

const OPERATION = "plan_invention";

type Planner = NonNullable<InventionWorkspaceConfig["planner"]>;

/** The planner's route, with its small depth by the model's record (when there is one) as a result field. */
const routeOf = async (
  context: InventionServiceContext,
  planner: Planner,
  workspace: string,
) => {
  const { depth, ...route } = plannerRoute(
    context.probe,
    planner,
    (await loadCosts(context, workspace)).history,
  );
  return {
    route,
    depthUsed: depth === undefined ? {} : { small_depth_used: depth },
  };
};

/** The small-leaf size the small builder model's record earns, so planner and dispatch agree on "small". */
const routedSmallLoc = async (
  context: InventionServiceContext,
  workspace: string,
  config: { readonly builder?: Builder } | null | undefined,
): Promise<number | undefined> => {
  const configured = config?.builder;
  return smallLocOf(
    configured === undefined
      ? undefined
      : (await routedBuilder(context, workspace, configured)).builder,
  );
};

/**
 * Where and how the planner runs, read from the workspace config and the probe: its command and
 * route, the test runner, the small-leaf size, the differential test runner command, and whether
 * this is a kernel workspace. `depthUsed` is the result field that names the small depth the route used.
 */
export const planSiteOf = async (
  context: InventionServiceContext,
  request: {
    readonly workspace: string;
    readonly nested?: boolean;
    readonly apply?: boolean;
  },
  config: InventionWorkspaceConfig,
): Promise<
  Result<
    {
      site: PlanSite;
      depthUsed: Awaited<ReturnType<typeof routeOf>>["depthUsed"];
    },
    AnalysisError
  >
> => {
  const { workspace } = request;
  const planner = config.planner!;
  const command = plannerCommand(context.probe, planner);
  if (!command.ok) return command;
  const runner = config.test_runner?.command;
  const smallLoc = await routedSmallLoc(context, workspace, config);
  const diffCommand = context.probe.diffCommand?.();
  const facts = await context.probe.runnerFacts?.(workspace, OPERATION);
  const kernelBrief =
    facts?.ok === true ? kernelBriefFactsOf(facts.value.files) : undefined;
  const { route, depthUsed } = await routeOf(context, planner, workspace);
  const references = request.apply
    ? await referencesOf(context, workspace, OPERATION)
    : [];
  return ok({
    depthUsed,
    site: {
      workspace,
      planner,
      command: command.value,
      ...route,
      ...(references.length > 0 && { references }),
      ...(runner !== undefined && { runner }),
      ...(smallLoc !== undefined && { smallLoc }),
      ...(diffCommand !== undefined && { diffCommand }),
      ...(kernelBrief !== undefined && { kernelBrief }),
      ...(request.nested === true && { nested: true }),
    },
  });
};
