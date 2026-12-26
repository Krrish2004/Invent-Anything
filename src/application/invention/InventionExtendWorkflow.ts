import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import type { extendInventionTreeInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import {
  placeFiles,
  type InventionAddedDependency,
  type InventionPlacement,
} from "../../domain/invention/inventionPlacement.js";
import { dryRun } from "../../domain/invention/inventionDryRun.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  checkRevision,
  commitCommands,
  scopeOf,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { withRefusals } from "./InventionPreviewCheck.js";
import {
  exclusive,
  loadInventionLedger,
  violationError,
} from "./InventionServiceSupport.js";

const OPERATION = "extend_invention_tree";

type Request = z.output<typeof extendInventionTreeInputSchema>;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

const noImports = (): AnalysisInputError =>
  new AnalysisInputError(
    OPERATION,
    {
      userMessage:
        "This server cannot read imports (the probe lacks imports), so it cannot place new files.",
      conformsToInputContract: true,
    },
    [{ path: ["files"], reason: "invalid_value" }],
  );

/** Every file the tree already builds or plans. */
const treePaths = (ledger: InventionLedger): string[] =>
  Object.values(ledger.nodes).flatMap((node) => [
    ...(node.build?.files.map((file) => file.path) ?? []),
    ...(node.decision?.kind === "buildable" ? (node.decision.files ?? []) : []),
  ]);

const shape = (placements: readonly InventionPlacement[]) =>
  placements.map(({ leafId, depends_on, ...rest }) => ({
    ...rest,
    leaf_id: leafId,
    depends_on: [...depends_on],
  }));

const withPlacements = (
  result: InventionResult,
  placed: {
    readonly placements: readonly InventionPlacement[];
    readonly dependencies: readonly InventionAddedDependency[];
  },
): InventionResult => ({
  ...result,
  placements: shape(placed.placements),
  added_dependencies: placed.dependencies.map((d) => ({ ...d })),
});

/** Place the new files on a ledger given the loc and import facts. */
const placeOn = (
  ledger: InventionLedger,
  files: readonly { path: string; loc: number }[],
  imports: ReadonlyMap<string, readonly string[]>,
) => {
  const placed = placeFiles(ledger, files, imports);
  return placed.ok ? placed : err(violationError(OPERATION, placed.error));
};

const commandsOf = (placed: {
  readonly placements: readonly InventionPlacement[];
  readonly dependencies: readonly InventionAddedDependency[];
}): InventionCommand[] => [
  ...placed.placements.map(
    ({ anchor, side, title, goal }): InventionCommand => ({
      kind: "insert",
      anchor,
      side,
      title,
      goal,
      integration: "none",
    }),
  ),
  ...placed.dependencies.map(({ node_id, on }): InventionCommand => ({
    kind: "depend",
    node_id,
    on,
  })),
];

const applyPlacements = (
  context: InventionServiceContext,
  request: Request,
  files: readonly { path: string; loc: number }[],
  imports: ReadonlyMap<string, readonly string[]>,
): Outcome => {
  const scope = scopeOf(OPERATION, request);
  return exclusive(context.store, context.queue, scope, async () => {
    const loaded = await loadInventionLedger(
      context.store,
      scope.workspace,
      OPERATION,
    );
    if (!loaded.ok) return loaded;
    const fresh = checkRevision(scope, loaded.value);
    if (!fresh.ok) return fresh;
    const placed = placeOn(loaded.value, files, imports);
    if (!placed.ok) return placed;
    const committed = await commitCommands(
      context,
      scope,
      placed.value.ledger,
      commandsOf(placed.value),
    );
    return committed.ok
      ? ok(withPlacements(committed.value, placed.value))
      : committed;
  });
};

const measureAndRead = async (
  context: InventionServiceContext,
  request: Request,
  ledger: InventionLedger,
) => {
  const { probe } = context;
  if (probe.imports === undefined) return err(noImports());
  const measured = await probe.measure(
    request.workspace,
    request.files,
    OPERATION,
  );
  if (!measured.ok) return measured;
  const all = [...new Set([...request.files, ...treePaths(ledger)])];
  // Type-only imports order nothing, so they must not join files into one unit.
  const imports = await probe.imports(request.workspace, all, OPERATION, {
    valueOnly: true,
  });
  if (!imports.ok) return imports;
  const files = measured.value.map(({ path, loc }) => ({ path, loc }));
  return ok({ files, imports: imports.value });
};

const prepare = async (context: InventionServiceContext, request: Request) => {
  const ledger = await loadInventionLedger(
    context.store,
    request.workspace,
    OPERATION,
  );
  if (!ledger.ok) return ledger;
  const facts = await measureAndRead(context, request, ledger.value);
  if (!facts.ok) return facts;
  const { files, imports } = facts.value;
  const placed = placeOn(ledger.value, files, imports);
  return placed.ok
    ? ok({ ledger: ledger.value, files, imports, placed: placed.value })
    : placed;
};

/** The extend preview: placements plus `would_refuse` from a dry run of the insert and depend commands, and the dry-run ledger. */
export const previewExtend = async (
  context: InventionServiceContext,
  request: Request,
): Promise<
  Result<{ result: InventionResult; ledger: InventionLedger }, AnalysisError>
> => {
  const prepared = await prepare(context, request);
  if (!prepared.ok) return prepared;
  const { ledger, placed } = prepared.value;
  const dry = dryRun(ledger, commandsOf(placed));
  return ok({
    ledger: dry.ledger,
    result: withRefusals(
      withPlacements(projectInvention(ledger), placed),
      dry.would_refuse,
    ),
  });
};

/** Place new workspace files into the tree from the import graph; with `apply`, insert them and log one event each. */
export const extendInWorkspace = async (
  context: InventionServiceContext,
  request: Request,
): Outcome => {
  if (!request.apply) {
    const previewed = await previewExtend(context, request);
    return previewed.ok ? ok(previewed.value.result) : previewed;
  }
  const prepared = await prepare(context, request);
  if (!prepared.ok) return prepared;
  return applyPlacements(
    context,
    request,
    prepared.value.files,
    prepared.value.imports,
  );
};
