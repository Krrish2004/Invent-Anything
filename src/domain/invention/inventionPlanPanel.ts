import { z } from "zod";
import { depthOf } from "./inventionTreeShape.js";

/** Most characters of one candidate summary in a plan result. */
export const PANEL_SUMMARY_LIMIT = 300;

/** A planner panel: how many independent answers a node gets, and how far below the root. */
export const planPanelSchema = z.strictObject({
  size: z
    .int()
    .min(1)
    .max(5)
    .default(3)
    .describe(
      "Independent planner answers per panel node, 1 to 5; 1 is a single planner.",
    ),
  depth: z
    .int()
    .min(0)
    .max(8)
    .default(1)
    .describe(
      "Nodes at most this many levels below the root get a panel: 0 is the root only, 1 the root and its two children.",
    ),
});

/** Parsed panel settings. */
export type PlanPanel = z.output<typeof planPanelSchema>;

/**
 * The panel a plan call runs with: the request's wins over the config's. Undefined, which means
 * today's single planner, when neither is given or the chosen size is 1.
 */
export const panelSettings = (
  configured: PlanPanel | undefined,
  requested: PlanPanel | undefined,
): PlanPanel | undefined => {
  const chosen = requested ?? configured;
  return chosen === undefined || chosen.size <= 1 ? undefined : chosen;
};

/** True when a node gets a panel: one is set and the node is at most `depth` levels below the root. */
export const panelApplies = (
  panel: PlanPanel | undefined,
  nodeId: string,
): boolean => panel !== undefined && depthOf(nodeId) <= panel.depth;

/**
 * What the panel did for one node. `chosen` says how the decision was reached: `judge` (the
 * judge's answer was applied), `only_valid` (the one valid candidate was applied without a judge),
 * `first_valid` (every judge attempt was refused and the first valid candidate was applied) or
 * `single` (no candidate was valid and the single planner ran).
 */
export const plannedPanelSchema = z.strictObject({
  candidates: z.int().min(0),
  valid: z.int().min(0),
  chosen: z.enum(["judge", "only_valid", "first_valid", "single"]),
  summaries: z.array(z.string().max(PANEL_SUMMARY_LIMIT)).max(5),
});

/** One node's panel report in a plan result. */
export type PlannedPanel = z.output<typeof plannedPanelSchema>;
