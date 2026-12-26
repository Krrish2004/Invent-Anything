import { INVENTION_STOPPED } from "../../domain/invention/inventionRunOwners.js";
import { budgetStops } from "./InventionBudget.js";
import { buildSkewStops } from "./InventionBuildSkew.js";
import type { Tally } from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { memoryStops } from "./InventionResourceGate.js";

/** Stop between starts, keeping the rows of work that already settled. */
export const stopped = async (
  context: InventionServiceContext,
  workspace: string,
  tally: Tally,
  signal?: AbortSignal,
): Promise<boolean> => {
  if (signal?.aborted === true) tally.cancelled = true;
  if (tally.cancelled || tally.notStarted !== undefined) return true;
  if (tally.journalIssues?.size) return true;
  if (!(await context.probe.stopRequested?.(workspace))) return false;
  tally.notStarted = [INVENTION_STOPPED];
  return true;
};

export const workStops = async (
  context: InventionServiceContext,
  workspace: string,
  tally: Tally,
  signal?: AbortSignal,
): Promise<boolean> =>
  (await stopped(context, workspace, tally, signal)) ||
  buildSkewStops(context.probe, tally) ||
  (await memoryStops(context.probe, tally)) ||
  budgetStops(context, workspace, tally);
