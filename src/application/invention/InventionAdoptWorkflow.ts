import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import { bootstrapAdopt } from "./InventionAdoptBootstrap.js";
import {
  ADOPT_OPERATION,
  adoptLeaf,
  buildRounds,
  missingPorts,
  refuse,
  testsByGroup,
  type AdoptOutcome,
  type AdoptRequest,
} from "./InventionAdoptLeaves.js";
import { dryRun } from "../../domain/invention/inventionDryRun.js";
import { extendInWorkspace, previewExtend } from "./InventionExtendWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  adoptCommands,
  noTestRefusals,
  uniqueRefusals,
  withRefusals,
} from "./InventionPreviewCheck.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

type Adopted = NonNullable<InventionResult["adopted"]>;

/** The adopt preview into an existing tree: the extend dry run, then each leaf's decide (assuming the knowledge its title, goal and file give) on the dry-run ledger. */
const previewAdopt = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  extendRequest: Parameters<typeof extendInWorkspace>[1],
): AdoptOutcome => {
  const { workspace } = request;
  const previewed = await previewExtend(context, extendRequest);
  if (!previewed.ok) return previewed;
  const { result, ledger } = previewed.value;
  const placements = result.placements ?? [];
  const found = await testsByGroup(
    context,
    workspace,
    placements.map((placement) => [placement.path]),
  );
  if (!found.ok) return found;
  const leaves = placements.map((placement, index) => ({
    placement,
    tests: found.value[index] ?? [],
    title: placement.title,
    goal: placement.goal,
  }));
  const commands = await adoptCommands(context, workspace, leaves, false);
  if (!commands.ok) return commands;
  const dry = dryRun(ledger, commands.value);
  const refusals = uniqueRefusals([
    result.would_refuse ?? [],
    dry.would_refuse,
    noTestRefusals(leaves),
  ]);
  return ok(
    withRefusals(
      {
        ...result,
        adopted: leaves.map(({ placement, tests }) => ({
          leaf_id: placement.leaf_id,
          path: placement.path,
          tests: [...tests],
        })),
      },
      refusals,
    ),
  );
};

const adoptIntoTree = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  signal?: AbortSignal,
): AdoptOutcome => {
  const { workspace } = request;
  const extendRequest = {
    workspace,
    files: request.files,
    apply: request.apply,
    ...(request.expected_revision === undefined
      ? {}
      : { expected_revision: request.expected_revision }),
  } as never;
  if (!request.apply) return previewAdopt(context, request, extendRequest);
  const extended = await extendInWorkspace(context, extendRequest);
  if (!extended.ok) return extended;
  const placements = extended.value.placements ?? [];
  const found = await testsByGroup(
    context,
    workspace,
    placements.map((placement) => [placement.path]),
  );
  if (!found.ok) return found;
  const adopted: Adopted = placements.map((placement, index) => ({
    leaf_id: placement.leaf_id,
    path: placement.path,
    tests: found.value[index] ?? [],
  }));
  for (const [index, placement] of placements.entries()) {
    const failure = await adoptLeaf(
      context,
      { workspace, placement, tests: adopted[index]?.tests ?? [] },
      signal,
    );
    if (failure === null) continue;
    const ledger = await loadInventionLedger(
      context.store,
      workspace,
      ADOPT_OPERATION,
    );
    if (!ledger.ok) return ledger;
    return ok({
      ...extended.value,
      ...projectInvention(ledger.value),
      adopted: adopted.slice(0, index),
      limitations: [failure],
    });
  }
  const ledger = await loadInventionLedger(
    context.store,
    workspace,
    ADOPT_OPERATION,
  );
  if (!ledger.ok) return ledger;
  const base = {
    ...extended.value,
    ...projectInvention(ledger.value),
    adopted,
  };
  if (!request.build) return ok(base);
  const built = await buildRounds(context, request, signal);
  return built.ok ? ok({ ...base, ...built.value }) : built;
};

/** Adopt existing workspace files into the tree: place, gather from source, decide, and with `build` build until complete. A workspace with no invention is bootstrapped first. */
export const adoptInWorkspace = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  signal?: AbortSignal,
): AdoptOutcome => {
  const missing = missingPorts(context);
  if (missing.length > 0) return refuse(missing);
  const existing = await context.store.read(request.workspace, ADOPT_OPERATION);
  if (!existing.ok) return existing;
  return existing.value === null
    ? bootstrapAdopt(context, request, signal)
    : adoptIntoTree(context, request, signal);
};
