// A type-only import back to the planner node: it is erased at build time, so IA's import scan
// adds no edge for it and the two files stay separate leaves (v14 P1).
import type { PlanSite } from "./InventionPlanNode.js";

/** The command and model of each attempt: the small model first on a deep node, then one with the normal model. */
export const attemptsFor = (
  site: Pick<PlanSite, "planner" | "command" | "model" | "small">,
  nodeId: string,
): readonly { command: readonly string[]; model?: string }[] => {
  const normal = {
    command: site.command,
    ...(site.model !== undefined && { model: site.model }),
  };
  const { small } = site;
  const deep = small !== undefined && nodeId.split(".").length >= small.depth;
  const first = deep ? { command: small.command, model: small.model } : normal;
  const tries = Array.from({ length: site.planner.attempts }, () => first);
  return deep ? [...tries, normal] : tries;
};
