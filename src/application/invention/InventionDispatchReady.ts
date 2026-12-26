import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { liveClaims } from "../../domain/invention/inventionClaims.js";
import type { DispatchInventionInput } from "../../domain/invention/inventionDispatchRequests.js";
import { nestedSourceOf } from "../../domain/invention/inventionNested.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { postOrder } from "../../domain/invention/inventionTreeShape.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import { dropDeadClaims } from "./InventionActiveRuns.js";
import { builderCommand } from "./InventionDispatchRun.js";
import type { Builder } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  loadInventionLedger,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { routedBuilder } from "./InventionSmallLocRouting.js";

const OPERATION = "dispatch_invention";

type ClaimStore = InventionLedgerStore &
  Required<
    Pick<InventionLedgerStore, "writeBrief" | "readClaims" | "writeClaims">
  >;

interface Ready {
  readonly store: ClaimStore;
  readonly builder: Builder;
  readonly command: readonly string[];
  readonly small: Pick<InventionResult, "small_loc_used">;
}

const refuse = (userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, {
      userMessage,
      conformsToInputContract: true,
    }),
  );

const keepsClaims = (store: InventionLedgerStore): store is ClaimStore =>
  store.writeBrief !== undefined &&
  store.readClaims !== undefined &&
  store.writeClaims !== undefined;

/** Resolve the builder, its command and the store capabilities dispatch needs. */
export const readied = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<Result<Ready, AnalysisError>> => {
  const { store } = context;
  const config = await store.readConfig?.(workspace, OPERATION);
  if (config !== undefined && !config.ok) return config;
  const configured = config?.value.builder;
  if (configured === undefined)
    return refuse("Declare builder in .ia/config.json to dispatch builders.");
  if (!keepsClaims(store))
    return refuse("This store cannot write briefs or keep build claims.");
  const { builder, used } = await routedBuilder(context, workspace, configured);
  const command = builderCommand(context.probe, builder);
  if (!command.ok) return command;
  const small: Ready["small"] =
    used === undefined ? {} : { small_loc_used: used };
  return ok({ store, builder, command: command.value, small });
};

/** Select open and held leaves from the same ledger and live claims. */
export const dispatchCandidates = async (
  context: InventionServiceContext,
  store: ClaimStore,
  request: DispatchInventionInput,
  tried: ReadonlySet<string>,
) => {
  const { workspace, node_ids: only } = request;
  const loaded = await loadInventionLedger(store, workspace, OPERATION);
  if (!loaded.ok) return loaded;
  if (request.apply) await dropDeadClaims(context, workspace, OPERATION);
  const claims = await store.readClaims(workspace, OPERATION);
  if (!claims.ok) return claims;
  const ledger = loaded.value;
  const statuses = inventionStatuses(ledger);
  const ids = postOrder(ledger.nodes).filter((id) => {
    const status = statuses.get(id);
    return (
      ledger.nodes[id]?.decision?.kind === "buildable" &&
      nestedSourceOf(ledger.nodes[id]) === undefined &&
      (status === "ready_to_build" || status === "stale") &&
      (only === undefined || only.includes(id))
    );
  });
  const eligible = new Set(ids);
  const live = liveClaims(claims.value, new Date()).filter((claim) =>
    eligible.has(claim.node_id),
  );
  const held = new Set(live.map((claim) => claim.node_id));
  const open = ids.filter((id) => !held.has(id) && !tried.has(id));
  return ok({ ledger, live, ids, open });
};
