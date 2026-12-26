import { smallLocLimit } from "../../domain/invention/inventionSmallLoc.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { Builder } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const DEFAULT_SMALL_LOC = 40;

export type SmallLocUsed = NonNullable<InventionResult["small_loc_used"]>;

/**
 * The builder with `small_loc` set to the limit its small model's recorded runs earn, and that
 * limit with its reason. Without a small model, or a readable history, the configured size is
 * kept. Dispatch and the invent estimate both route through this, so they agree.
 */
export const routedBuilder = async (
  context: InventionServiceContext,
  workspace: string,
  builder: Builder,
): Promise<{ builder: Builder; used?: SmallLocUsed }> => {
  const model = builder.small_model;
  if (model === undefined) return { builder };
  const read = await context.store.readCostHistory?.(workspace, "invent");
  const record =
    read?.ok === true
      ? read.value.history.builder_by_model?.[model]
      : undefined;
  const used = smallLocLimit(
    builder.small_loc ?? DEFAULT_SMALL_LOC,
    model,
    record,
  );
  return {
    builder: { ...builder, small_loc: used.limit },
    used,
  };
};

/** The limit `invent` reports for the workspace's builder; nothing without a small model. */
export const smallLocUsedOf = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<{ small_loc_used?: SmallLocUsed }> => {
  const config = await context.store.readConfig?.(workspace, "invent");
  const configured = config?.ok === true ? config.value.builder : undefined;
  if (configured === undefined) return {};
  const { used } = await routedBuilder(context, workspace, configured);
  return used === undefined ? {} : { small_loc_used: used };
};
