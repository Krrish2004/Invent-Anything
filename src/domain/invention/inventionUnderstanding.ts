import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  INVENTION_LEDGER_FORMAT,
  INVENTION_ROOT_ID,
} from "./inventionLedger.js";
import type { InventionKnowledge, InventionLedger } from "./inventionLedger.js";
import { findNode, reviseLedger } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";

/** A revision 1 ledger holding only the root node, with nothing known yet. */
export const startInvention = (
  name: string,
  goal: string,
  architectureFirst?: boolean,
): InventionLedger => ({
  format: INVENTION_LEDGER_FORMAT,
  version: 1,
  name,
  revision: 1,
  ...(architectureFirst === true ? { architecture_first: true } : {}),
  nodes: {
    [INVENTION_ROOT_ID]: {
      node_id: INVENTION_ROOT_ID,
      title: name,
      goal,
      knowledge: null,
      decision: null,
      build: null,
    },
  },
});

/** Store or replace a node's knowledge at the next revision; allowed in any state. */
export const recordKnowledge = (
  ledger: InventionLedger,
  nodeId: string,
  knowledge: InventionKnowledge,
): Result<InventionLedger, InventionViolation> => {
  const found = findNode(ledger, nodeId);
  return found.ok
    ? ok(reviseLedger(ledger, [{ ...found.value, knowledge }]))
    : found;
};
