import { z } from "zod";
import { offsetDateTimeSchema } from "../offsetDateTime.js";
import { ok } from "../result.js";
import type { Result } from "../result.js";
import { inventionNodeIdSchema, inventionText } from "./inventionLedger.js";
import { agentOwner } from "./inventionRunOwners.js";
import { violation } from "./inventionViolation.js";
import type { InventionViolation } from "./inventionViolation.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { preOrder } from "./inventionTreeShape.js";

/** One agent's time-limited claim on a node. */
export const inventionClaimSchema = z.strictObject({
  node_id: inventionNodeIdSchema,
  agent: inventionText(200),
  claimed_at: offsetDateTimeSchema,
  expires_at: offsetDateTimeSchema,
});

/** At most 512 claims. */
export const inventionClaimsSchema = z.array(inventionClaimSchema).max(512);

/** Inferred type of {@link inventionClaimSchema}. */
export type InventionClaim = z.output<typeof inventionClaimSchema>;

type Statuses = ReadonlyMap<string, InventionNodeStatus>;

/** Time expires ordinary leases. A dispatch owner holds its node until release or verified recovery. */
export const liveClaims = (
  claims: readonly InventionClaim[],
  now: Date,
): InventionClaim[] =>
  claims.filter(
    (claim) =>
      Date.parse(claim.expires_at) > now.getTime() ||
      agentOwner(claim.agent) !== undefined,
  );

const elsewhere = (claim: InventionClaim): InventionViolation => ({
  rule: "claimed_elsewhere",
  node_id: claim.node_id,
  message:
    agentOwner(claim.agent) === undefined
      ? `Node ${claim.node_id} is claimed by ${claim.agent} until ${claim.expires_at}.`
      : `Node ${claim.node_id} is held by ${claim.agent} pending release or recovery.`,
});

/** A `claimed_elsewhere` violation when a live claim blocks `agent` on the node, else null. */
export const claimBlocks = (
  claims: readonly InventionClaim[],
  nodeId: string,
  agent: string | undefined,
  now: Date,
): InventionViolation | null => {
  const blocking = liveClaims(claims, now).find(
    (claim) =>
      claim.node_id === nodeId &&
      (agent === undefined || claim.agent !== agent),
  );
  return blocking === undefined ? null : elsewhere(blocking);
};

const claimable = (status: InventionNodeStatus | undefined): boolean =>
  status === "ready_to_build" || status === "stale";

const notReady = (nodeId: string, status: InventionNodeStatus | undefined) => {
  if (status === undefined)
    return violation("unknown_node", nodeId, `Node ${nodeId} does not exist.`);
  return violation(
    status === "waiting" ? "upstream_incomplete" : "not_buildable",
    nodeId,
    `Node ${nodeId} is ${status}, not ready_to_build or stale.`,
  );
};

interface ClaimRequest {
  readonly node_id?: string;
  readonly agent: string;
  readonly now: Date;
  readonly ttl_ms: number;
}

const choose = (
  live: readonly InventionClaim[],
  statuses: Statuses,
  request: ClaimRequest,
): Result<string, InventionViolation> => {
  const { node_id: nodeId, agent, now } = request;
  if (nodeId !== undefined) {
    const status = statuses.get(nodeId);
    if (!claimable(status)) return notReady(nodeId, status);
    const blocked = claimBlocks(live, nodeId, agent, now);
    return blocked === null ? ok(nodeId) : { ok: false, error: blocked };
  }
  const first = preOrder(Object.fromEntries(statuses)).find(
    (id) =>
      claimable(statuses.get(id)) && claimBlocks(live, id, agent, now) === null,
  );
  return first === undefined
    ? violation(
        "nothing_to_claim",
        "1",
        "No ready_to_build or stale node is free to claim.",
      )
    : ok(first);
};

/** Claim a named node, or the first free ready node in pre-order; expired claims are dropped. */
export const claimNode = (
  claims: readonly InventionClaim[],
  statuses: Statuses,
  request: ClaimRequest,
): Result<
  { claim: InventionClaim; claims: InventionClaim[] },
  InventionViolation
> => {
  const { agent, now, ttl_ms } = request;
  const live = liveClaims(claims, now);
  const chosen = choose(live, statuses, request);
  if (!chosen.ok) return chosen;
  const claim: InventionClaim = {
    node_id: chosen.value,
    agent,
    claimed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + ttl_ms).toISOString(),
  };
  const kept = live.filter((other) => other.node_id !== claim.node_id);
  return ok({ claim, claims: [...kept, claim] });
};

/** Remove the agent's claim on the node; another agent's claim is refused. */
export const releaseClaim = (
  claims: readonly InventionClaim[],
  nodeId: string,
  agent: string,
): Result<InventionClaim[], InventionViolation> => {
  const other = claims.find(
    (claim) => claim.node_id === nodeId && claim.agent !== agent,
  );
  if (other !== undefined) return { ok: false, error: elsewhere(other) };
  return ok(claims.filter((claim) => claim.node_id !== nodeId));
};
