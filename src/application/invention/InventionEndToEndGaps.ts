import { endToEndGaps } from "../../domain/invention/inventionEndToEnd.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

/** The end-to-end gaps of the workspace's tree as limitation lines; none when the ledger cannot be read. */
export const endToEndGapsOf = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<string[]> => {
  const loaded = await loadInventionLedger(context.store, workspace, "invent");
  return loaded.ok ? endToEndGaps(loaded.value) : [];
};
