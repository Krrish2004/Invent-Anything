import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { describeExistingSource } from "../../domain/invention/inventionExisting.js";
import type {
  InventionBuildFile,
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import {
  mountMatches,
  mountOf,
  subtreeBuildFiles,
  subtreePins,
} from "../../domain/invention/inventionMount.js";
import type { InventionMountRef } from "../../domain/invention/inventionMount.js";
import {
  inventionStatuses,
  passingBuildId,
} from "../../domain/invention/inventionStatus.js";
import { violation } from "../../domain/invention/inventionViolation.js";
import type { InventionViolation } from "../../domain/invention/inventionViolation.js";
import { ok } from "../../domain/result.js";
import type { Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import { linkedPorts } from "./InventionLinkedLedgerPorts.js";
import type { ReadLedger } from "./InventionLinkedLedgerPorts.js";

export type { ReadLedger } from "./InventionLinkedLedgerPorts.js";

const OPERATION = "submit_invention_build";

/** Where a mounted subtree came from. */
export interface MountedFrom {
  readonly workspace: string;
  readonly node_id: string;
}

type Failure = AnalysisError | InventionViolation;

const drift = (nodeId: string, message: string) =>
  violation("mount_drift", nodeId, message);

const onDiskMatches = (
  recorded: readonly { path: string; sha256: string }[],
  measured: readonly InventionBuildFile[],
): boolean => {
  const byPath = new Map(measured.map((file) => [file.path, file.sha256]));
  return recorded.every((file) => byPath.get(file.path) === file.sha256);
};

/** Names the first pinned leaf of the mounted subtree whose software the other workspace no longer pins with the recorded digest; a failed lookup counts. Undefined when every pin holds or the probe cannot pin. */
const lostPin = async (
  probe: InventionBuildProbe,
  other: InventionLedger,
  mount: InventionMountRef,
): Promise<string | undefined> => {
  const { pinOf } = probe;
  if (pinOf === undefined) return undefined;
  for (const pin of subtreePins(other, mount.node_id)) {
    const found = await pinOf(mount.workspace, pin.source, OPERATION);
    const held =
      found.ok &&
      found.value !== null &&
      "digest" in found.value &&
      found.value.digest === pin.digest;
    if (!held)
      return `Existing software of node ${pin.node_id} in ${mount.workspace} (${describeExistingSource(pin.source)}) is no longer pinned as recorded.`;
  }
  return undefined;
};

/** Compare a mount with the other workspace as it is now: its ledger's subtree digest, the recorded files on disk, then the pins of its existing leaves. Shared by the submit check and the drift watch. */
const compareMount = async (
  read: ReadLedger | undefined,
  probe: InventionBuildProbe,
  nodeId: string,
  mount: InventionMountRef,
): Promise<Result<null, Failure>> => {
  const loaded =
    read === undefined ? ok(null) : await read(mount.workspace, OPERATION);
  if (!loaded.ok) return loaded;
  const other = loaded.value;
  if (other === null)
    return drift(
      nodeId,
      `Workspace ${mount.workspace} has no invention ledger to mount from.`,
    );
  const matched = mountMatches(other, inventionStatuses(other), mount);
  if (!matched.ok) return matched;
  const recorded = subtreeBuildFiles(other, mount.node_id);
  const measured = await probe.measure(
    mount.workspace,
    recorded.map((file) => file.path),
    OPERATION,
  );
  if (!measured.ok) return measured;
  if (!onDiskMatches(recorded, measured.value))
    return drift(
      nodeId,
      `Files of ${mount.node_id} in ${mount.workspace} changed on disk since they were verified.`,
    );
  const lost = await lostPin(probe, other, mount);
  return lost === undefined ? ok(null) : drift(nodeId, lost);
};

/** When the node mounts another workspace's subtree, that ledger's digest, the files on disk and the pins of its existing leaves must still match; returns where it was mounted from. The other ledger is read through the probe's `readLinkedLedger` when it has one, else through `readLedger`. */
export const checkMount = async (
  readLedger: ReadLedger | undefined,
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  nodeId: string,
): Promise<Result<MountedFrom | undefined, Failure>> => {
  const mount = mountOf(
    Object.hasOwn(ledger.nodes, nodeId) ? ledger.nodes[nodeId] : undefined,
  );
  if (mount === undefined) return ok(undefined);
  const read = linkedPorts(probe).readLinkedLedger ?? readLedger;
  const compared = await compareMount(read, probe, nodeId, mount);
  if (!compared.ok) return compared;
  return ok({ workspace: mount.workspace, node_id: mount.node_id });
};

/** Whether the subtree a built node mounts no longer matches its mount: the other ledger is missing or unreadable, its subtree digest moved, a recorded file measures differently or a pin changed. False without a passing build, a mount or the `readLinkedLedger` port. */
export const mountDrifted = async (
  probe: InventionBuildProbe,
  node: InventionNode,
): Promise<boolean> => {
  const mount = mountOf(node);
  const read = linkedPorts(probe).readLinkedLedger;
  if (mount === undefined || read === undefined) return false;
  if (passingBuildId(node) === null) return false;
  return !(await compareMount(read, probe, node.node_id, mount)).ok;
};
