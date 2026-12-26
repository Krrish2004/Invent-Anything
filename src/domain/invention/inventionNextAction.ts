import { missingResearch } from "./inventionResearch.js";
import {
  INVENTION_ROOT_ID,
  type InventionLedger,
  type InventionNode,
} from "./inventionLedger.js";
import { nestedSourceOf } from "./inventionNested.js";
import { nestedGuidance } from "./inventionNestedBrief.js";
import {
  decompositionClosed,
  upstreamIdsOf,
  type InventionNodeStatus,
} from "./inventionStatus.js";
import { postOrder, preOrder } from "./inventionTreeShape.js";

/** The kinds of single next step an invention can need. */
export const INVENTION_ACTIONS = [
  "record_knowledge",
  "decide",
  "build",
  "rebuild",
  "resolve_blocked",
  "bounded",
  "complete",
] as const;

/** One of {@link INVENTION_ACTIONS}. */
export type InventionActionKind = (typeof INVENTION_ACTIONS)[number];

/** The single next step: the chosen node and what to do with it. */
export interface InventionNextAction {
  readonly action: InventionActionKind;
  readonly node_id: string;
  readonly title: string;
  readonly goal: string;
  readonly guidance: string;
}

type Statuses = ReadonlyMap<string, InventionNodeStatus>;

const GUIDANCE: Readonly<Record<InventionActionKind, string>> = {
  record_knowledge:
    "Gather what is known about this node, then call record_invention_knowledge with what it is, what it does and how it works or will be built, or call gather_invention_knowledge with a target or an exported evidence bundle to draft it from REA evidence. Cite every source and mark it observed, derived or inferred.",
  decide:
    "Call decide_invention_node. Split the node into exactly two smaller parts and state the glue that joins them, or stop: atomic_fact when it already exists or is already true, buildable when one class or algorithm within 120 non-blank lines realizes it, blocked when a named constraint forbids it. To make room under a split node without losing its built children, use kind regroup.",
  build:
    "Get this node's contract with inspect_invention view brief, build it test-first, then call submit_invention_build with require_red: true. A buildable leaf is one unit aiming at 120 non-blank lines; a built file may spill up to 240. With several builders, each calls claim_invention_node first and passes the same agent to submit_invention_build. A split node is the glue that joins its two children, with a test over them together.",
  rebuild:
    "This node's files changed since its build; rebuild it with submit_invention_build.",
  resolve_blocked:
    "This constraint is a new root, not an end. Reopen this node with decide_invention_node, then decompose lifting the constraint exactly like the root: knowledge first, then split into two parts until every leaf is buildable or an atomic fact. Mark it blocked with invariant: true only when a law forbids it.",
  bounded:
    "A law bounds this invention: the constraint. The best achievable is not stated. Reopen the affected ancestor and aim its goal at what is achievable.",
  complete: "Every node is built and verified. The invention is complete.",
};

const upstreamComplete = (
  ledger: InventionLedger,
  statuses: Statuses,
  id: string,
): boolean => {
  const node = Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;
  return (
    node !== undefined &&
    upstreamIdsOf(node).every((up) => statuses.get(up) === "complete")
  );
};

const isStale = (statuses: Statuses, id: string): boolean =>
  statuses.get(id) === "stale";

/** The `ready_to_build` nodes and the stale nodes whose upstream is complete, in post-order; empty while decomposition is open. */
export const buildFrontier = (
  ledger: InventionLedger,
  statuses: Statuses,
): string[] =>
  decompositionClosed(statuses) &&
  (ledger.architecture_first !== true ||
    ![...statuses.values()].includes("blocked"))
    ? postOrder(ledger.nodes).filter(
        (id) =>
          statuses.get(id) === "ready_to_build" ||
          (isStale(statuses, id) && upstreamComplete(ledger, statuses, id)),
      )
    : [];

const firstInPreOrder = (
  ledger: InventionLedger,
  statuses: Statuses,
  wanted: readonly InventionNodeStatus[],
): string | undefined =>
  preOrder(ledger.nodes).find((id) => {
    const status = statuses.get(id);
    return status !== undefined && wanted.includes(status);
  });

const actionFor = (
  ledger: InventionLedger,
  statuses: Statuses,
): { action: InventionActionKind; node_id: string } => {
  const open = firstInPreOrder(ledger, statuses, [
    "needs_knowledge",
    "needs_decision",
  ]);
  if (open !== undefined) {
    const action =
      statuses.get(open) === "needs_knowledge" ? "record_knowledge" : "decide";
    return { action, node_id: open };
  }
  const contingent = firstInPreOrder(ledger, statuses, ["needs_resolution"]);
  if (contingent !== undefined)
    return { action: "resolve_blocked", node_id: contingent };
  const [firstReady] = buildFrontier(ledger, statuses);
  if (firstReady !== undefined) {
    const action = isStale(statuses, firstReady) ? "rebuild" : "build";
    return { action, node_id: firstReady };
  }
  if (statuses.get(INVENTION_ROOT_ID) === "complete") {
    return { action: "complete", node_id: INVENTION_ROOT_ID };
  }
  const invariant = firstInPreOrder(ledger, statuses, ["blocked"]);
  // A sound ledger never reaches the root fallback below: some rule above or an invariant node matches.
  return invariant === undefined
    ? { action: "resolve_blocked", node_id: INVENTION_ROOT_ID }
    : { action: "bounded", node_id: invariant };
};

const guidanceFor = (
  action: InventionActionKind,
  node: InventionNode | undefined,
): string => {
  const nested = nestedSourceOf(node);
  if (nested !== undefined && (action === "build" || action === "rebuild"))
    return nestedGuidance(nested.path);
  const decision = node?.decision;
  if (action !== "bounded" || decision?.kind !== "blocked")
    return GUIDANCE[action];
  const achievable = decision.best_achievable ?? "not stated";
  return `A law bounds this invention: ${decision.constraint}. The best achievable is ${achievable}. Reopen the affected ancestor and aim its goal at what is achievable.`;
};

/** The one next step of the invention, chosen deterministically from the statuses. */
export const nextInventionAction = (
  ledger: InventionLedger,
  statuses: Statuses,
): InventionNextAction => {
  const { action, node_id } = actionFor(ledger, statuses);
  const node = Object.hasOwn(ledger.nodes, node_id)
    ? ledger.nodes[node_id]
    : undefined;
  return {
    action,
    node_id,
    title: node?.title ?? "",
    goal: node?.goal ?? "",
    guidance:
      (ledger.architecture_first === true && node !== undefined
        ? missingResearch(node)
        : undefined) ?? guidanceFor(action, node),
  };
};
