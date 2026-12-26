import { err, ok } from "../result.js";
import type { Result } from "../result.js";
import { INVENTION_ROOT_ID } from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import type { InventionProposedNode } from "./inventionResults.js";

type Applied = { ledger: InventionLedger; commands: InventionCommand[] };

const knowledgeCommand = (
  node: InventionProposedNode,
  sourceRoot: string,
): InventionCommand => ({
  kind: "record_knowledge",
  node_id: node.node_id,
  knowledge: {
    what_it_is: node.title,
    what_it_does: node.goal,
    sources: [
      {
        basis: "observed",
        reference:
          node.file === undefined ? sourceRoot : `${sourceRoot}/${node.file}`,
      },
    ],
  },
});

const decideCommand = (
  node: InventionProposedNode,
  byId: ReadonlyMap<string, InventionProposedNode>,
): InventionCommand | null => {
  if (node.kind === "undecided") return null;
  if (node.kind === "buildable") {
    const file = node.file ?? node.title;
    return {
      kind: "decide",
      node_id: node.node_id,
      decision: {
        kind: "buildable",
        interface: `Matches the observed module ${file}.`,
        approach: "Rebuild from the observed source.",
        test_plan: `Tests that pin the observed behavior of ${file}.`,
        estimated_loc: node.estimated_loc ?? 1,
        depends_on: node.depends_on ?? [],
        ...(node.files !== undefined && node.files.length > 0
          ? { files: node.files }
          : {}),
      },
    };
  }
  const child = (n: number) => byId.get(`${node.node_id}.${n}`);
  const [left, right] = [child(1), child(2)];
  return {
    kind: "decide",
    node_id: node.node_id,
    decision: {
      kind: "split",
      glue: node.glue ?? "Combines the two parts.",
      // `glue` is prose, not a file. A split proposal node that names no
      // file of its own (every dependency and directory proposal) has no
      // glue file to build, so it completes with its children.
      ...(node.file === undefined && (node.files ?? []).length === 0
        ? { integration: "none" as const }
        : {}),
      children: [
        { title: left?.title ?? "", goal: left?.goal ?? "" },
        { title: right?.title ?? "", goal: right?.goal ?? "" },
      ],
    },
  };
};

/** Applies a proposed decomposition to a fresh ledger, returning the ledger and every command applied. */
export const applyProposal = (
  ledger: InventionLedger,
  proposal: readonly InventionProposedNode[],
  sourceRoot: string,
): Result<Applied, InventionViolation> => {
  const root = ledger.nodes[INVENTION_ROOT_ID];
  if (root?.knowledge != null || root?.decision != null)
    return violation(
      "proposal_needs_fresh_invention",
      INVENTION_ROOT_ID,
      "A proposal can only be applied to an invention with no knowledge or decision at the root.",
    );
  const byId = new Map(proposal.map((n) => [n.node_id, n]));
  const commands = proposal.flatMap((node) => {
    const decide = decideCommand(node, byId);
    return [knowledgeCommand(node, sourceRoot), ...(decide ? [decide] : [])];
  });
  let current = ledger;
  for (const command of commands) {
    const next = applyInventionCommand(current, command);
    if (!next.ok) return err(next.error);
    current = next.value;
  }
  return ok({ ledger: current, commands });
};
