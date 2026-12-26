import { ok } from "../result.js";
import type { Result } from "../result.js";
import { buildableNode, reopenNode } from "./inventionLeafRules.js";
import { amendNode, type InventionAmendInput } from "./inventionAmend.js";
import {
  splitLeafInPlace,
  type InventionSplitInPlaceInput,
} from "./inventionSplitInPlace.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { findNode, reviseLedger, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { regroupNode } from "./inventionRegroup.js";
import type { InventionRegroupInput } from "./inventionRegroup.js";
import { swapSubtrees } from "./inventionSwap.js";
import { splitNode } from "./inventionSplitRule.js";
import type { InventionSplitInput } from "./inventionSplitRule.js";

/** A request to set a split's integration, with the split's own test command when that changes too. */
type InventionIntegrationInput = {
  readonly kind: "integration";
  readonly integration: "none" | "tests";
  readonly test_command?: readonly string[];
};

/** What an agent asks to record for a node: split, stop as a leaf, or reopen. */
export type InventionDecisionInput =
  | InventionAmendInput
  | InventionSplitInPlaceInput
  | InventionSplitInput
  | Exclude<InventionDecision, { kind: "split" }>
  | { readonly kind: "reopen" }
  | InventionRegroupInput
  | { readonly kind: "swap"; readonly with: string }
  | InventionIntegrationInput;

type Outcome = Result<InventionLedger, InventionViolation>;

/** True when the two commands are the same words in the same order. */
const sameWords = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((word, index) => word === b[index]);

/**
 * Set a split's integration. A given `test_command` is stored as a copy in place of the split's
 * own, and a recorded build that ran another command is dropped: it does not stand for the new
 * command, so the split is ready to build again and its next build runs the given one. Without a
 * `test_command` the split keeps its command and its build, which is how a decision logged before
 * the field existed replays. No check runs here: event replay and adoption apply this too.
 */
const setIntegration = (
  ledger: InventionLedger,
  node: InventionNode,
  input: InventionIntegrationInput,
): Outcome => {
  const decision = node.decision;
  if (decision?.kind !== "split")
    return violation(
      "not_decided",
      node.node_id,
      `Node ${node.node_id} is not a split, so it has no integration to set.`,
    );
  const command = input.test_command;
  const outdated =
    command !== undefined &&
    node.build !== null &&
    !sameWords(node.build.test_command, command);
  return ok(
    reviseLedger(ledger, [
      {
        ...node,
        decision: {
          ...decision,
          integration: input.integration,
          ...(command !== undefined && { test_command: [...command] }),
        },
        build: outdated ? null : node.build,
      },
    ]),
  );
};

/** Split a node into two children, stop it as a leaf, reopen it, regroup it, swap it with another subtree, or set a split's integration; refusals name the broken rule. */
export const decideNode = (
  ledger: InventionLedger,
  nodeId: string,
  input: InventionDecisionInput,
): Outcome => {
  const found = findNode(ledger, nodeId);
  if (!found.ok) return found;
  const node = found.value;
  if (input.kind === "reopen") return reopenNode(ledger, node);
  if (input.kind === "regroup") return regroupNode(ledger, node, input);
  if (input.kind === "swap") return swapSubtrees(ledger, nodeId, input.with);
  if (input.kind === "integration") return setIntegration(ledger, node, input);
  if (input.kind === "amend") return amendNode(ledger, node, input);
  if (input.kind === "split_in_place")
    return splitLeafInPlace(ledger, node, input);
  if (node.knowledge === null) {
    return violation(
      "knowledge_required",
      nodeId,
      `Node ${nodeId} has no recorded knowledge. Record what it is and does, with sources, before deciding.`,
    );
  }
  if (node.decision !== null) {
    return violation(
      "already_decided",
      nodeId,
      `Node ${nodeId} already has a ${node.decision.kind} decision. Reopen it first to decide again.`,
    );
  }
  if (input.kind === "split") return splitNode(ledger, node, input);
  if (input.kind === "buildable") return buildableNode(ledger, node, input);
  return ok(reviseLedger(ledger, [{ ...node, decision: input }]));
};
