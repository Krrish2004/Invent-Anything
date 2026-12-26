import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { oversizedNotes } from "../../domain/invention/inventionDependencyLayout.js";
import { dryRun } from "../../domain/invention/inventionDryRun.js";
import type { DryRunRefusal } from "../../domain/invention/inventionDryRun.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import { applyProposal } from "../../domain/invention/inventionProposalApply.js";
import type {
  InventionProposedNode,
  InventionResult,
} from "../../domain/invention/inventionResults.js";
import { ok, type Result } from "../../domain/result.js";
import { draftDecision, type AdoptPlacement } from "./InventionAdoptLeaves.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { expectedTest } from "./InventionTestResolution.js";

/** A leaf an adopt preview places: its node and files, and the tests discovered for it. */
export type PreviewLeaf = {
  readonly placement: AdoptPlacement;
  readonly tests: readonly string[];
  readonly title?: string;
  readonly goal?: string;
};

/** Each refusal once, in first-seen order. */
export const uniqueRefusals = (
  lists: readonly (readonly DryRunRefusal[])[],
): DryRunRefusal[] => {
  const seen = new Set<string>();
  return lists.flat().filter((one) => {
    const key = `${one.node_id}\u0000${one.reason}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** The result with its `would_refuse` list (empty when apply would succeed). */
export const withRefusals = (
  result: InventionResult,
  refusals: readonly DryRunRefusal[],
): InventionResult => ({ ...result, would_refuse: [...refusals] });

/** One entry per leaf with no discovered test, naming the colocated test to write. */
export const noTestRefusals = (
  leaves: readonly PreviewLeaf[],
): DryRunRefusal[] =>
  leaves
    .filter((leaf) => leaf.tests.length === 0)
    .map(({ placement }) => ({
      node_id: placement.leaf_id,
      reason: `no tests discovered; write ${expectedTest(placement.files ?? [placement.path])}`,
    }));

/** One entry per oversized proposal leaf; `oversizedNotes` starts each note with its node id. */
export const oversizedRefusals = (
  nodes: readonly InventionProposedNode[],
): DryRunRefusal[] =>
  oversizedNotes(nodes).map((note) => {
    const split = note.indexOf(" ");
    return {
      node_id: split < 0 ? note : note.slice(0, split),
      reason: split < 0 ? note : note.slice(split + 1),
    };
  });

/**
 * The commands adopt would make for each leaf after gathering: the knowledge
 * and the decide built from `draftDecision` with the leaf's discovered tests.
 * A preview does not gather (that reads source and may ask for evidence), so it
 * assumes the knowledge a leaf already has, or else the title, goal and file
 * the placement names. `keepKnowledge` skips the assumed knowledge for leaves
 * whose knowledge the ledger already records.
 */
export const adoptCommands = async (
  context: InventionServiceContext,
  workspace: string,
  leaves: readonly PreviewLeaf[],
  keepKnowledge: boolean,
): Promise<Result<InventionCommand[], AnalysisError>> => {
  const commands: InventionCommand[] = [];
  for (const leaf of leaves) {
    const { placement } = leaf;
    if (!keepKnowledge)
      commands.push({
        kind: "record_knowledge",
        node_id: placement.leaf_id,
        knowledge: {
          what_it_is: leaf.title ?? placement.path,
          what_it_does: leaf.goal ?? `Source file ${placement.path}.`,
          sources: [{ basis: "observed", reference: placement.path }],
        },
      });
    const drafted = await draftDecision(
      context,
      workspace,
      placement,
      leaf.tests,
    );
    if (!drafted.ok) return drafted;
    commands.push({
      kind: "decide",
      node_id: placement.leaf_id,
      decision: drafted.value,
    });
  }
  return ok(commands);
};

/** What applying a proposal to this ledger would refuse; the commands apply to the ledger as `applyProposal` does. */
export const proposalRefusals = (
  ledger: InventionLedger,
  proposal: readonly InventionProposedNode[],
  sourceRoot: string,
): DryRunRefusal[] => {
  const applied = applyProposal(ledger, proposal, sourceRoot);
  return applied.ok
    ? dryRun(applied.value.ledger, []).would_refuse
    : [{ node_id: applied.error.node_id, reason: applied.error.message }];
};

/**
 * What bootstrap adopt would refuse on a workspace with no ledger: the
 * structure commands apply would commit (the proposal minus buildable decides,
 * whose knowledge it keeps as the assumed gathered knowledge), then each leaf's
 * decide from its source and discovered tests, all dry-run on a fresh ledger;
 * then a note for each leaf without tests and each oversized file.
 */
export const bootstrapRefusals = async (
  context: InventionServiceContext,
  plan: {
    readonly workspace: string;
    readonly fresh: InventionLedger;
    readonly proposal: readonly InventionProposedNode[];
    readonly leaves: readonly PreviewLeaf[];
    /** Commands that decide existing-software leaves, applied before the source leaves. */
    readonly existing?: readonly InventionCommand[];
  },
): Promise<Result<DryRunRefusal[], AnalysisError>> => {
  const { workspace, fresh, proposal, leaves } = plan;
  const notes = [...noTestRefusals(leaves), ...oversizedRefusals(proposal)];
  const applied = applyProposal(fresh, proposal, workspace);
  if (!applied.ok)
    return ok([
      { node_id: applied.error.node_id, reason: applied.error.message },
      ...notes,
    ]);
  const structure = applied.value.commands.filter(
    (c) => !(c.kind === "decide" && c.decision.kind === "buildable"),
  );
  const decides = await adoptCommands(context, workspace, leaves, true);
  if (!decides.ok) return decides;
  const dry = dryRun(fresh, [
    ...structure,
    ...(plan.existing ?? []),
    ...decides.value,
  ]);
  return ok(uniqueRefusals([dry.would_refuse, notes]));
};
