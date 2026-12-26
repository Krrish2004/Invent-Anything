import { ok } from "../result.js";
import type { Result } from "../result.js";
import { INVENTION_MAX_DEPTH, INVENTION_MAX_NODES } from "./inventionLedger.js";
import type {
  InventionKnowledge,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { reviseLedger, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { pushDownChildren } from "./inventionRenumber.js";
import { childIdsOf, depthOf, isWithinSubtree } from "./inventionTreeShape.js";

/** A request to insert a level under a split node, keeping its built children. */
export type InventionRegroupInput = {
  readonly kind: "regroup";
  readonly title: string;
  readonly goal: string;
  readonly glue: string;
  readonly knowledge: InventionKnowledge;
  readonly second: { readonly title: string; readonly goal: string };
};

type Outcome = Result<InventionLedger, InventionViolation>;

// Same normalization as Split rule (not exported there).
const normalized = (title: string): string =>
  title.trim().toLowerCase().replace(/\s+/gu, " ");

const deepestBelow = (ledger: InventionLedger, id: string): number =>
  Math.max(
    ...Object.keys(ledger.nodes)
      .filter((key) => isWithinSubtree(id, key))
      .map(depthOf),
  );

/** Push a split node's children into a new first child and add a new second child. */
export const regroupNode = (
  ledger: InventionLedger,
  node: InventionNode,
  input: InventionRegroupInput,
): Outcome => {
  const id = node.node_id;
  if (node.decision?.kind !== "split") {
    return violation(
      "not_regroupable",
      id,
      `Node ${id} is not split, so there is no level to insert. Decide it as a split first, or reopen it.`,
    );
  }
  const titles = [input.title, input.second.title].map(normalized);
  if (titles[0] === titles[1] || titles.includes(normalized(node.title))) {
    return violation(
      "trivial_split",
      id,
      "The two groups must differ from each other and from the node title. Name two genuinely different parts.",
    );
  }
  if (deepestBelow(ledger, id) + 1 > INVENTION_MAX_DEPTH) {
    return violation(
      "depth_limit",
      id,
      `Regrouping ${id} would push its subtree past the maximum depth ${INVENTION_MAX_DEPTH}. Simplify the subtree first.`,
    );
  }
  if (Object.keys(ledger.nodes).length + 2 > INVENTION_MAX_NODES) {
    return violation(
      "node_limit",
      id,
      `Regrouping would exceed ${INVENTION_MAX_NODES} nodes. Simplify the design first.`,
    );
  }
  const [firstId, secondId] = childIdsOf(id);
  const first: InventionNode = {
    node_id: firstId,
    title: input.title,
    goal: input.goal,
    knowledge: input.knowledge,
    decision: { kind: "split", glue: input.glue },
    build: null,
  };
  const second: InventionNode = {
    node_id: secondId,
    title: input.second.title,
    goal: input.second.goal,
    knowledge: null,
    decision: null,
    build: null,
  };
  return ok(
    reviseLedger(pushDownChildren(ledger, id), [
      { ...node, build: null },
      first,
      second,
    ]),
  );
};
