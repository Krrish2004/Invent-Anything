import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { inventionBrief } from "../../domain/invention/inventionBrief.js";
import {
  claimNode,
  liveClaims,
  releaseClaim,
  type InventionClaim,
} from "../../domain/invention/inventionClaims.js";
import type { claimInventionNodeInputSchema } from "../../domain/invention/inventionAgentRequests.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { err, ok, type Result } from "../../domain/result.js";
import { recoverableClaims } from "./InventionActiveRuns.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  exclusive,
  loadInventionLedger,
  violationError,
} from "./InventionServiceSupport.js";

const OPERATION = "claim_invention_node";

type Request = z.output<typeof claimInventionNodeInputSchema>;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

const unsupported = (): AnalysisInputError =>
  new AnalysisInputError(OPERATION, {
    userMessage:
      "This store keeps no build claims, so nodes cannot be claimed.",
    conformsToInputContract: true,
  });

const change = (
  claims: readonly InventionClaim[],
  request: Request,
  now: Date,
  statuses: ReturnType<typeof inventionStatuses>,
): Result<
  { claims: readonly InventionClaim[]; claim?: InventionClaim },
  InventionViolation
> => {
  if (request.release) {
    const released = releaseClaim(claims, request.node_id ?? "", request.agent);
    return released.ok ? ok({ claims: released.value }) : released;
  }
  return claimNode(claims, statuses, {
    ...(request.node_id === undefined ? {} : { node_id: request.node_id }),
    agent: request.agent,
    now,
    ttl_ms: request.ttl_ms,
  });
};

/** Claim a ready node for one builder agent, or release its claim; returns the node's brief when claiming. */
export const claimInWorkspace = (
  context: InventionServiceContext,
  request: Request,
  now: () => Date = () => new Date(),
): Outcome => {
  const { readClaims, writeClaims } = context.store;
  if (readClaims === undefined || writeClaims === undefined)
    return Promise.resolve(err(unsupported()));
  const { workspace } = request;
  const scope = { operation: OPERATION, workspace };
  return exclusive(context.store, context.queue, scope, async () => {
    const loaded = await loadInventionLedger(
      context.store,
      workspace,
      OPERATION,
    );
    if (!loaded.ok) return loaded;
    const current = await readClaims(workspace, OPERATION);
    if (!current.ok) return current;
    const claims = request.release
      ? current.value
      : (await recoverableClaims(context.probe, scope, current.value)).kept;
    const at = now();
    const statuses = inventionStatuses(loaded.value);
    const changed = change(claims, request, at, statuses);
    if (!changed.ok) return err(violationError(OPERATION, changed.error));
    const { claim } = changed.value;
    const brief =
      claim === undefined
        ? ok(undefined)
        : inventionBrief(loaded.value, statuses, claim.node_id, workspace);
    if (!brief.ok) return err(violationError(OPERATION, brief.error));
    const written = await writeClaims(
      workspace,
      changed.value.claims,
      OPERATION,
    );
    if (!written.ok) return written;
    return ok({
      ...projectInvention(loaded.value),
      ...(claim && { claim }),
      claims: liveClaims(changed.value.claims, at),
      ...(brief.value !== undefined && { brief: brief.value }),
    });
  });
};
