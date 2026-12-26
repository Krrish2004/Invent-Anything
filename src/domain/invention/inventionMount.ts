import { createHash } from "node:crypto";
import { ok } from "../result.js";
import type { Result } from "../result.js";
import type { InventionExistingSource } from "./inventionExistingSource.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { preOrder } from "./inventionTreeShape.js";
import { violation } from "./inventionViolation.js";
import type { InventionViolation } from "./inventionViolation.js";

/** A build file of a subtree node, as recorded in its ledger. */
export interface SubtreeBuildFile {
  readonly node_id: string;
  readonly path: string;
  readonly sha256: string;
}

/** A recorded mount: another workspace's node and the digest of its subtree. */
export interface InventionMountRef {
  readonly workspace: string;
  readonly node_id: string;
  readonly digest: string;
}

/** A pinned existing leaf of a subtree: the software it names and the pin digest its build recorded. */
export interface SubtreePin {
  readonly node_id: string;
  readonly source: InventionExistingSource;
  readonly digest: string;
}

/** The mount a buildable decision records, if any. */
export const mountOf = (
  node: InventionNode | undefined,
): InventionMountRef | undefined =>
  node?.decision?.kind === "buildable" ? node.decision.mounts : undefined;

const subtreeNodes = (
  ledger: InventionLedger,
  nodeId: string,
): InventionNode[] =>
  preOrder(ledger.nodes, nodeId).map((id) => ledger.nodes[id] as InventionNode);

/** Build files of every node at or below `nodeId`, in pre-order; empty for an unknown node. */
export const subtreeBuildFiles = (
  ledger: InventionLedger,
  nodeId: string,
): SubtreeBuildFile[] =>
  subtreeNodes(ledger, nodeId).flatMap((node) =>
    (node.build?.files ?? []).map(({ path, sha256 }) => ({
      node_id: node.node_id,
      path,
      sha256,
    })),
  );

/** Every node at or below `nodeId` whose decision names existing software and whose build recorded a pin, in pre-order; empty for an unknown node. */
export const subtreePins = (
  ledger: InventionLedger,
  nodeId: string,
): SubtreePin[] =>
  subtreeNodes(ledger, nodeId).flatMap((node) => {
    const source =
      node.decision?.kind === "buildable"
        ? node.decision.existing?.source
        : undefined;
    const digest = node.build?.pin?.digest;
    return source === undefined || digest === undefined
      ? []
      : [{ node_id: node.node_id, source, digest }];
  });

/** Sha256 over the sorted `node_id:sha256` lines of the subtree's build files; null when the node is unknown or any node of the subtree is not complete. */
export const subtreeDigest = (
  ledger: InventionLedger,
  nodeId: string,
  statuses: ReadonlyMap<string, InventionNodeStatus> = inventionStatuses(
    ledger,
  ),
): string | null => {
  const nodes = subtreeNodes(ledger, nodeId);
  if (nodes.length === 0) return null;
  if (nodes.some((node) => statuses.get(node.node_id) !== "complete"))
    return null;
  const lines = subtreeBuildFiles(ledger, nodeId)
    .map((file) => `${file.node_id}:${file.sha256}`)
    .sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
};

/** Accept the mount when the other ledger's node is complete and its subtree digest is unchanged; otherwise refuse `mount_drift`. */
export const mountMatches = (
  otherLedger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
  mount: InventionMountRef,
): Result<string, InventionViolation> => {
  const digest = subtreeDigest(otherLedger, mount.node_id, statuses);
  if (digest === null)
    return violation(
      "mount_drift",
      mount.node_id,
      `Node ${mount.node_id} of ${mount.workspace} is unknown or not complete, so it cannot be mounted.`,
    );
  return digest === mount.digest
    ? ok(digest)
    : violation(
        "mount_drift",
        mount.node_id,
        `Subtree ${mount.node_id} of ${mount.workspace} changed: its digest is ${digest}, not the recorded ${mount.digest}.`,
      );
};
