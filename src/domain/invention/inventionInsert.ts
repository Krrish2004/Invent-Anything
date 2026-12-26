import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  INVENTION_MAX_DEPTH,
  INVENTION_MAX_NODES,
  INVENTION_ROOT_ID,
} from "./inventionLedger.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { reviseLedger, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { depthOf, isWithinSubtree } from "./inventionTreeShape.js";

/** Which side of the anchor the new leaf is built on. */
export type InventionInsertSide = "after" | "before";

/** Where the new leaf and the moved anchor subtree sit below the anchor. */
const slots = (side: InventionInsertSide) =>
  side === "after" ? { moved: "1", fresh: "2" } : { moved: "2", fresh: "1" };

/** Maps an id to its place after the subtree at `anchor` moves down one level. */
export const insertedId = (
  anchor: string,
  side: InventionInsertSide,
  id: string,
): string =>
  isWithinSubtree(anchor, id)
    ? `${anchor}.${slots(side).moved}${id.slice(anchor.length)}`
    : id;

const rewrite = (
  decision: InventionDecision | null,
  remap: (id: string) => string,
): InventionDecision | null =>
  (decision?.kind === "buildable" || decision?.kind === "split") &&
  decision.depends_on !== undefined
    ? { ...decision, depends_on: decision.depends_on.map(remap) }
    : decision;

const clip = (text: string, limit: number): string => text.slice(0, limit);

/** The new leaf's text and, for inserts logged since v5, the inserted split's integration. */
type InsertedLeaf = {
  readonly title: string;
  readonly goal: string;
  readonly integration?: "none" | "tests";
};

const groupNode = (
  anchor: InventionNode,
  leaf: InsertedLeaf,
): InventionNode => ({
  node_id: anchor.node_id,
  title: clip(`${anchor.title} and ${leaf.title}`, 200),
  goal: clip(`${anchor.goal} Then: ${leaf.goal}`, 4000),
  knowledge: {
    what_it_is: `Groups ${anchor.title} with ${leaf.title}.`,
    what_it_does: "Joins the two; both children's tests run together.",
    sources: [{ basis: "derived", reference: "extend_invention_tree" }],
  },
  decision: {
    kind: "split",
    glue: "no glue; both children's tests together",
    // Only inserts that say so; an older logged insert replays as before.
    ...(leaf.integration === undefined
      ? {}
      : { integration: leaf.integration }),
  },
  build: null,
});

/** Insert a new leaf next to `anchor`: the anchor's subtree moves down a level and a split takes its place. */
export const insertLeaf = (
  ledger: InventionLedger,
  anchor: string,
  side: InventionInsertSide,
  leaf: InsertedLeaf,
): Result<
  { readonly ledger: InventionLedger; readonly leafId: string },
  InventionViolation
> => {
  const target = Object.hasOwn(ledger.nodes, anchor)
    ? ledger.nodes[anchor]
    : undefined;
  if (target === undefined || anchor === INVENTION_ROOT_ID) {
    return violation(
      "not_insertable",
      anchor,
      `Node ${anchor} cannot take an inserted leaf: it must exist and must not be the root.`,
    );
  }
  const inside = Object.keys(ledger.nodes).filter((id) =>
    isWithinSubtree(anchor, id),
  );
  if (Math.max(...inside.map(depthOf)) + 1 > INVENTION_MAX_DEPTH) {
    return violation(
      "depth_limit",
      anchor,
      `Inserting at ${anchor} would push its subtree past the maximum depth ${INVENTION_MAX_DEPTH}. Simplify the subtree first.`,
    );
  }
  if (Object.keys(ledger.nodes).length + 2 > INVENTION_MAX_NODES) {
    return violation(
      "node_limit",
      anchor,
      `Inserting would exceed ${INVENTION_MAX_NODES} nodes. Simplify the design first.`,
    );
  }
  const remap = (id: string): string => insertedId(anchor, side, id);
  const leafId = `${anchor}.${slots(side).fresh}`;
  const moved = Object.values(ledger.nodes).map((node) => ({
    ...node,
    node_id: remap(node.node_id),
    decision: rewrite(node.decision, remap),
  }));
  const fresh: InventionNode = {
    node_id: leafId,
    title: leaf.title,
    goal: leaf.goal,
    knowledge: null,
    decision: null,
    build: null,
  };
  const next = reviseLedger({ ...ledger, nodes: {} }, [
    ...moved,
    groupNode(target, leaf),
    fresh,
  ]);
  return ok({ ledger: next, leafId });
};
