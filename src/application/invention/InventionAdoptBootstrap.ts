import { basename } from "node:path";
import { oversizedNotes } from "../../domain/invention/inventionDependencyLayout.js";
import { applyInventionCommand } from "../../domain/invention/inventionMethod.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { applyProposal } from "../../domain/invention/inventionProposalApply.js";
import type {
  InventionProposedNode,
  InventionResult,
} from "../../domain/invention/inventionResults.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import {
  ADOPT_OPERATION,
  adoptLeaf,
  buildRounds,
  leafPlacement,
  proposeLayout,
  testsByGroup,
  type AdoptOutcome,
  type AdoptRequest,
} from "./InventionAdoptLeaves.js";
import {
  commitCommands,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { ensureRunner } from "./InventionAdoptRunner.js";
import { withExternals } from "./InventionAdoptExternals.js";
import { bootstrapRefusals, withRefusals } from "./InventionPreviewCheck.js";
import {
  exclusive,
  loadInventionLedger,
  violationError,
} from "./InventionServiceSupport.js";
import { progressFor } from "./InventionProgress.js";
import { startInWorkspace } from "./InventionStartCommit.js";

type Proposal = readonly InventionProposedNode[];

/**
 * Apply the proposal's structure to the freshly started invention. Leaf
 * decisions are deliberately left out: each leaf is gathered from its source
 * and then decided from that source with its discovered tests (exactly as for
 * a leaf adopted into an existing tree), so the proposal's placeholder leaf
 * decisions would only have to be reopened. The proposal's leaf knowledge
 * stays; gathering replaces it. Splits carry `integration: "none"`.
 */
const applyStructure = (
  context: InventionServiceContext,
  workspace: string,
  proposal: Proposal,
  existing: readonly InventionCommand[],
): AdoptOutcome => {
  const scope = { operation: ADOPT_OPERATION, workspace };
  return exclusive(context.store, context.queue, scope, async () => {
    const loaded = await loadInventionLedger(
      context.store,
      workspace,
      ADOPT_OPERATION,
    );
    if (!loaded.ok) return loaded;
    const applied = applyProposal(loaded.value, proposal, workspace);
    if (!applied.ok) return err(violationError(ADOPT_OPERATION, applied.error));
    const commands: InventionCommand[] = [
      ...applied.value.commands.filter(
        (c) => !(c.kind === "decide" && c.decision.kind === "buildable"),
      ),
      ...existing,
    ];
    let ledger = loaded.value;
    for (const command of commands) {
      const next = applyInventionCommand(ledger, command);
      if (!next.ok) return err(violationError(ADOPT_OPERATION, next.error));
      ledger = next.value;
    }
    return commitCommands(context, scope, ledger, commands);
  });
};

/** Adopt each leaf in order; stops at the first failure with a limitation, else returns the projection. */
const adoptAll = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  plan: {
    readonly leaves: Proposal;
    readonly adopted: NonNullable<InventionResult["adopted"]>;
    readonly base: InventionResult;
  },
  signal?: AbortSignal,
): AdoptOutcome => {
  const { workspace } = request;
  const { leaves, adopted, base } = plan;
  const note = progressFor(context, ADOPT_OPERATION);
  let failed: { index: number; reason: string } | null = null;
  for (const [index, leaf] of leaves.entries()) {
    const reason = await adoptLeaf(
      context,
      {
        workspace,
        placement: leafPlacement(leaf),
        tests: adopted[index]?.tests ?? [],
      },
      signal,
    );
    if (reason === null) {
      note("adopted", index + 1, leaves.length, leaf.node_id);
      continue;
    }
    failed = { index, reason };
    break;
  }
  const ledger = await loadInventionLedger(
    context.store,
    workspace,
    ADOPT_OPERATION,
  );
  if (!ledger.ok) return ledger;
  const projected = { ...base, ...projectInvention(ledger.value) };
  return ok(
    failed === null
      ? { ...projected, adopted: [...adopted] }
      : {
          ...projected,
          adopted: adopted.slice(0, failed.index),
          limitations: [failed.reason],
        },
  );
};

/** Start an invention from adopted files: infer a runner, order the files by imports, build the tree, adopt every leaf, then build. */
export const bootstrapAdopt = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  signal?: AbortSignal,
): AdoptOutcome => {
  const { workspace } = request;
  const name = request.name ?? (basename(workspace) || "workspace");
  const goal =
    request.goal ?? `Rebuild ${request.files.length} files in build order.`;
  const reasons = await ensureRunner(context, workspace, request.apply);
  if (!reasons.ok) return reasons;
  const layout = await proposeLayout(context, request, name);
  if (!layout.ok) return layout;
  const external = await withExternals(context, request, layout.value);
  if (!external.ok) return external;
  const proposed = { value: external.value.proposal };
  const existing = external.value.commands;
  const leaves = proposed.value.filter(
    (n) => n.kind === "buildable" && !external.value.ids.has(n.node_id),
  );
  progressFor(context, ADOPT_OPERATION)(
    "proposed",
    proposed.value.length,
    proposed.value.length,
  );
  const why = reasons.value.length > 0 ? { reasons: reasons.value } : {};
  const oversized = oversizedNotes(proposed.value);
  const noted = oversized.length > 0 ? { ...why, limitations: oversized } : why;
  const found = await testsByGroup(
    context,
    workspace,
    leaves.map((leaf) => leafPlacement(leaf).files ?? []),
  );
  if (!found.ok) return found;
  const adopted = leaves.map((leaf, index) => ({
    leaf_id: leaf.node_id,
    path: leafPlacement(leaf).path,
    tests: found.value[index] ?? [],
  }));
  if (!request.apply) {
    const fresh = startInvention(name, goal);
    const refusals = await bootstrapRefusals(context, {
      workspace,
      fresh,
      proposal: proposed.value,
      existing,
      leaves: leaves.map((leaf, index) => ({
        placement: leafPlacement(leaf),
        tests: adopted[index]?.tests ?? [],
      })),
    });
    if (!refusals.ok) return refusals;
    return ok(
      withRefusals(
        {
          ...projectInvention(fresh),
          proposal: [...proposed.value],
          adopted,
          ...noted,
        },
        refusals.value,
      ),
    );
  }
  const started = await startInWorkspace(context, { workspace, name, goal });
  if (!started.ok) return started;
  const laid = await applyStructure(
    context,
    workspace,
    proposed.value,
    existing,
  );
  if (!laid.ok) return laid;
  const base: InventionResult = {
    ...laid.value,
    proposal: [...proposed.value],
    ...why,
  };
  const finished = await adoptAll(
    context,
    request,
    { leaves, adopted, base },
    signal,
  );
  if (!finished.ok || finished.value.limitations !== undefined) return finished;
  const noting = (r: InventionResult): InventionResult => {
    const all = [...(r.limitations ?? []), ...oversized];
    return all.length > 0 ? { ...r, limitations: all } : r;
  };
  // Building waits for every node to be decided, so an oversized file stops it here.
  if (!request.build || oversized.length > 0) return ok(noting(finished.value));
  progressFor(context, ADOPT_OPERATION)(
    "building",
    leaves.length,
    leaves.length,
  );
  const built = await buildRounds(context, request, signal);
  return built.ok ? ok(noting({ ...finished.value, ...built.value })) : built;
};
