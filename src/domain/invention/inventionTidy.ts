import type { InventionLedger } from "./inventionLedger.js";
import { preOrder } from "./inventionTreeShape.js";

/** Ids of split nodes with no `integration` setting and no build files, in pre-order. */
export const glueFreeSplits = (ledger: InventionLedger): string[] =>
  preOrder(ledger.nodes).filter((id) => {
    const node = ledger.nodes[id];
    return (
      node?.decision?.kind === "split" &&
      node.decision.integration === undefined &&
      (node.build === null || node.build.files.length === 0)
    );
  });
