import { nestedSourceOf } from "../../domain/invention/inventionNested.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { modelUsed, smallModelFor } from "./InventionDispatchModel.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { routedBuilder } from "./InventionSmallLocRouting.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "invent";

/**
 * The model the next builder run would use, to pick the per-model cost estimate. When the builder
 * has a `small_model` and every leaf waiting to be built would run small on its first attempt, that
 * is the small model; with any larger leaf, or no small model, it is the normal model (the batch
 * is priced at its dearer model so the budget is not overrun). Nothing for a command builder,
 * which carries no model, or when the config or ledger cannot be read.
 */
export const nextBuilderModel = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<string | undefined> => {
  const config = await context.store.readConfig?.(workspace, OPERATION);
  const configured = config?.ok === true ? config.value.builder : undefined;
  if (configured === undefined || configured.preset === undefined)
    return undefined;
  const { builder } = await routedBuilder(context, workspace, configured);
  const normal = modelUsed(builder, undefined);
  if (builder.small_model === undefined) return normal;
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return normal;
  const statuses = inventionStatuses(loaded.value);
  const waiting = Object.entries(loaded.value.nodes).filter(([id, node]) => {
    const status = statuses.get(id);
    return (
      node.decision?.kind === "buildable" &&
      nestedSourceOf(node) === undefined &&
      (status === "ready_to_build" || status === "stale")
    );
  });
  const allSmall =
    waiting.length > 0 &&
    waiting.every(
      ([, node]) =>
        node.decision?.kind === "buildable" &&
        smallModelFor(
          builder,
          { estimated_loc: node.decision.estimated_loc },
          1,
        ) !== undefined,
    );
  return allSmall ? builder.small_model : normal;
};
