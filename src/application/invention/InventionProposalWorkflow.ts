import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { orderUnits } from "../../domain/invention/inventionDependencyGraph.js";
import { dependencyProposal } from "../../domain/invention/inventionDependencyLayout.js";
import { proposeInventionTree } from "../../domain/invention/inventionProposal.js";
import { applyProposal } from "../../domain/invention/inventionProposalApply.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { proposeInventionTreeInputSchema } from "../../domain/invention/inventionRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  commitCommands,
  type InventionScope,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { proposalRefusals, withRefusals } from "./InventionPreviewCheck.js";
import {
  exclusive,
  loadInventionLedger,
  violationError,
} from "./InventionServiceSupport.js";

const OPERATION = "propose_invention_tree";

type Request = z.output<typeof proposeInventionTreeInputSchema>;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

const noScanner = (): AnalysisInputError =>
  new AnalysisInputError(
    OPERATION,
    {
      userMessage:
        "This server cannot scan a source directory, so it cannot propose a decomposition.",
      conformsToInputContract: true,
    },
    [{ path: ["source_dir"], reason: "invalid_value" }],
  );

type Scanned = readonly { path: string; loc: number }[];

/** `source_dir` relative to the workspace, "" when equal, null when outside. */
const sourcePrefix = (workspace: string, sourceDir: string): string | null => {
  const root = workspace.replace(/\/+$/u, "");
  const dir = sourceDir.replace(/\/+$/u, "");
  if (dir === root) return "";
  return dir.startsWith(`${root}/`) ? dir.slice(root.length + 1) : null;
};

const strip = (prefix: string, path: string): string | null => {
  if (prefix === "") return path;
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : null;
};

/** Dependency-ordered proposal, or null when imports cannot be read for this layout. */
const dependencyNodes = async (
  probe: InventionBuildProbe,
  request: Request,
  scanned: Scanned,
  name: string,
): Promise<Result<
  InventionResult["proposal"] & object,
  AnalysisError
> | null> => {
  const { imports } = probe;
  const prefix = sourcePrefix(request.workspace, request.source_dir);
  if (imports === undefined || prefix === null) return null;
  const join = (path: string): string =>
    prefix === "" ? path : `${prefix}/${path}`;
  const found = await imports.call(
    probe,
    request.workspace,
    scanned.map((file) => join(file.path)),
    OPERATION,
  );
  if (!found.ok) return found;
  const relative = new Map<string, readonly string[]>();
  for (const [path, targets] of found.value) {
    const key = strip(prefix, path);
    if (key === null) continue;
    relative.set(
      key,
      targets.flatMap((target) => strip(prefix, target) ?? []),
    );
  }
  return ok(dependencyProposal(orderUnits(scanned, relative), name));
};

const applyInWorkspace = (
  context: InventionServiceContext,
  scope: InventionScope,
  request: Request,
  proposal: InventionResult["proposal"] & object,
): Outcome =>
  exclusive(context.store, context.queue, scope, async () => {
    const loaded = await loadInventionLedger(
      context.store,
      scope.workspace,
      OPERATION,
    );
    if (!loaded.ok) return loaded;
    const applied = applyProposal(loaded.value, proposal, request.source_dir);
    if (!applied.ok) return err(violationError(OPERATION, applied.error));
    const committed = await commitCommands(
      context,
      scope,
      applied.value.ledger,
      applied.value.commands,
    );
    return committed.ok ? ok({ ...committed.value, proposal }) : committed;
  });

const DIRECTORY_FALLBACK =
  "The dependency strategy needs an import scan of a source_dir inside the workspace, so this proposal fell back to the directory strategy.";

/** Scan a source tree, propose a binary decomposition from its structure, and with `apply` record it in a fresh invention. */
export const proposeInWorkspace = async (
  context: InventionServiceContext,
  request: Request,
): Outcome => {
  const { scanSources } = context.probe;
  if (!scanSources) return err(noScanner());
  const scope: InventionScope = {
    operation: OPERATION,
    workspace: request.workspace,
  };
  const scanned = await scanSources.call(
    context.probe,
    request.source_dir,
    OPERATION,
  );
  if (!scanned.ok) return scanned;
  const ledger = await loadInventionLedger(
    context.store,
    request.workspace,
    OPERATION,
  );
  if (!ledger.ok) return ledger;
  const ordered =
    request.strategy === "dependency"
      ? await dependencyNodes(
          context.probe,
          request,
          scanned.value,
          ledger.value.name,
        )
      : null;
  if (ordered !== null && !ordered.ok) return ordered;
  const proposal =
    ordered?.value ?? proposeInventionTree(scanned.value, ledger.value.name);
  const noted =
    request.strategy === "dependency" && ordered === null
      ? { limitations: [DIRECTORY_FALLBACK] }
      : {};
  if (!request.apply)
    return ok(
      withRefusals(
        { ...projectInvention(ledger.value), proposal, ...noted },
        proposalRefusals(ledger.value, proposal, request.source_dir),
      ),
    );
  const applied = await applyInWorkspace(context, scope, request, proposal);
  return applied.ok ? ok({ ...applied.value, ...noted }) : applied;
};
