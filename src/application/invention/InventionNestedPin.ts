import { join } from "node:path";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { describeExistingSource } from "../../domain/invention/inventionExisting.js";
import type {
  InventionNoPin,
  InventionPin,
} from "../../domain/invention/inventionExisting.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import {
  asNestedSource,
  NESTED_MAX_DEPTH,
} from "../../domain/invention/inventionNested.js";
import {
  nestedDigest,
  nestedPinnedLeaves,
  nestedProgress,
  nestedRecordedFiles,
} from "../../domain/invention/inventionNestedDigest.js";
import {
  nestedFolder,
  nestedPathProblem,
} from "../../domain/invention/inventionNestedSource.js";
import type { InventionNestedSource } from "../../domain/invention/inventionNestedSource.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import { linkedPorts } from "./InventionLinkedLedgerPorts.js";
import { cut, messageOf } from "./InventionRunStart.js";

// The longest detail a recorded pin may hold (`build.pin.detail` of the ledger), and how many changed files a detail names.
const DETAIL_LIMIT = 1000;
const NAMED_FILES = 3;
const NO_PIN = "no pin found";
const MOVED = "it pins with another digest now";

type Found = InventionPin | InventionNoPin;
type RecordedFile = ReturnType<typeof nestedRecordedFiles>[number];
type PinnedLeaf = ReturnType<typeof nestedPinnedLeaves>[number];

/** A nested invention to pin: the workspace that holds its folder, its source, and how many levels of nested inventions down it lies (1 when not given). */
interface NestedTarget {
  readonly workspace: string;
  readonly source: InventionNestedSource;
  readonly operation: string;
  readonly depth?: number;
}

// One nested invention under check: `dir` is its absolute folder, `label` its path from the first workspace, which the details name.
interface Child {
  readonly dir: string;
  readonly label: string;
  readonly operation: string;
  readonly depth: number;
}

const notStarted = (label: string): string =>
  `no invention has been started in ${label}`;

const reverifyFirst = (label: string): string =>
  `reverify the invention in ${label} first.`;

/** The folder and the ledger of the nested invention, or the detail that says why there is none to pin. */
const openChild = async (
  probe: InventionBuildProbe,
  target: NestedTarget,
  label: string,
): Promise<Result<{ dir: string; ledger: InventionLedger }, string>> => {
  const { workspace, source, operation } = target;
  const folder = nestedFolder(source.path);
  const { nestedWorkspace, readLinkedLedger } = linkedPorts(probe);
  const dir =
    nestedWorkspace === undefined
      ? ok(join(workspace, folder))
      : await nestedWorkspace(workspace, folder, operation);
  if (!dir.ok) return err(messageOf(dir.error));
  if (dir.value === null) return err(notStarted(label));
  if (readLinkedLedger === undefined)
    return err(
      "this IA server cannot read nested inventions: its probe has no reader for linked ledgers",
    );
  const read = await readLinkedLedger(dir.value, operation);
  if (!read.ok)
    return err(
      `${notStarted(label)}, or its ledger cannot be read (${cut(messageOf(read.error))})`,
    );
  if (read.value === null) return err(notStarted(label));
  return ok({ dir: dir.value, ledger: read.value });
};

/** The detail when a recorded file of the nested invention measures differently now or cannot be measured; undefined when every file is as recorded. */
const changedFiles = async (
  probe: InventionBuildProbe,
  child: Child,
  recorded: readonly RecordedFile[],
): Promise<string | undefined> => {
  const { dir, label, operation } = child;
  if (recorded.length === 0) return undefined;
  const paths = recorded.map((file) => file.path);
  const measured = await probe.measure(dir, paths, operation);
  if (!measured.ok)
    return `the files of the invention in ${label} cannot be measured (${cut(messageOf(measured.error))}); ${reverifyFirst(label)}`;
  const seen = new Map(measured.value.map((file) => [file.path, file.sha256]));
  const moved = recorded.filter((file) => seen.get(file.path) !== file.sha256);
  if (moved.length === 0) return undefined;
  const named = moved.slice(0, NAMED_FILES).map((file) => file.path);
  const more = moved.length - named.length;
  const list = `${named.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `files of the invention in ${label} changed on disk since they were verified (${list}); ${reverifyFirst(label)}`;
};

/** The pin a recorded leaf of the nested invention has now: a nested one from one level down, any other from the probe's own `pinOf`. A failed or empty lookup is a detail. */
const pinNow = async (
  probe: InventionBuildProbe,
  child: Child,
  leaf: PinnedLeaf,
): Promise<Found> => {
  const { dir: workspace, label, operation, depth } = child;
  const source = asNestedSource(leaf.source);
  if (source !== undefined) {
    const deeper = { workspace, source, operation, depth: depth + 1 };
    return pinAt(probe, deeper, label);
  }
  const found = await probe.pinOf?.(workspace, leaf.source, operation);
  if (found === undefined) return { detail: NO_PIN };
  if (!found.ok) return { detail: messageOf(found.error) };
  return found.value ?? { detail: NO_PIN };
};

/** The detail of the first pinned leaf that is not pinned as recorded any more; undefined when every pin holds. */
const changedPin = async (
  probe: InventionBuildProbe,
  child: Child,
  leaves: readonly PinnedLeaf[],
): Promise<string | undefined> => {
  for (const leaf of leaves) {
    const nested = asNestedSource(leaf.source);
    const now = await pinNow(probe, child, leaf);
    if ("digest" in now && now.digest === leaf.digest) continue;
    // A deeper invention that is not pinned explains itself: its detail names its own folder.
    if (nested !== undefined && !("digest" in now)) return now.detail;
    const what =
      nested === undefined
        ? describeExistingSource(leaf.source)
        : `nested invention in ${nested.path}`;
    const why = "digest" in now ? MOVED : now.detail;
    return `node ${leaf.node_id} of the invention in ${child.label} (${what}) is no longer pinned as recorded (${cut(why)}); ${reverifyFirst(child.label)}`;
  }
  return undefined;
};

/** One level of the check. `within` is the path of the workspace from the first one (empty at the top); it only shapes the folder the details name. */
const pinAt = async (
  probe: InventionBuildProbe,
  target: NestedTarget,
  within: string,
): Promise<Found> => {
  const { source, operation, depth = 1 } = target;
  const folder = nestedFolder(source.path);
  const label = within === "" ? folder : `${within}/${folder}`;
  if (depth > NESTED_MAX_DEPTH)
    return {
      detail: `nested inventions are more than ${NESTED_MAX_DEPTH} levels deep: ${label} is at level ${depth}. Build that part inside its parent invention instead.`,
    };
  const problem = nestedPathProblem(source.path);
  if (problem !== undefined) return { detail: problem };
  const opened = await openChild(probe, target, label);
  if (!opened.ok) return { detail: opened.error };
  const { dir, ledger } = opened.value;
  const statuses = inventionStatuses(ledger);
  const digest = nestedDigest(ledger, statuses);
  if (digest === null)
    return {
      detail: `the invention in ${label} is not complete (${nestedProgress(ledger, statuses)}). Finish it with the same tools on that folder, then submit this node again with files [].`,
    };
  const child: Child = { dir, label, operation, depth };
  const files = nestedRecordedFiles(ledger);
  const pins = nestedPinnedLeaves(ledger);
  const moved = await changedFiles(probe, child, files);
  const lost = moved ?? (await changedPin(probe, child, pins));
  if (lost !== undefined) return { detail: lost };
  const detail = `nested invention in ${label} is complete and unchanged (files: ${files.length}, pins: ${pins.length})`;
  return { digest, detail: cut(detail, DETAIL_LIMIT) };
};

/**
 * The pin of a nested invention, as `probe.pinOf` answers it: its ledger must be complete, its recorded build and test files must measure the same on disk, and its own pinned leaves must still pin as recorded (a nested one is asked one level deeper, down to `NESTED_MAX_DEPTH`).
 * The digest is `nestedDigest` of its ledger. Every failure, a ledger that cannot be read included, is `ok({ detail })`, never an error result; nothing is written.
 */
export const nestedPinOf = async (
  probe: InventionBuildProbe,
  target: NestedTarget,
): Promise<Result<InventionPin | InventionNoPin, AnalysisError>> =>
  ok(await pinAt(probe, target, ""));

/** The probe with `pinOf` answering for nested inventions too: a nested source is pinned by {@link nestedPinOf} over the given probe, any other source by the probe's own `pinOf` (no pin when it has none). Every other member is the same. */
export const withNestedPins = (
  probe: InventionBuildProbe,
): InventionBuildProbe => ({
  ...probe,
  pinOf: async (workspace, source, operation) => {
    const nested = asNestedSource(source);
    if (nested !== undefined)
      return nestedPinOf(probe, { workspace, source: nested, operation });
    return probe.pinOf?.(workspace, source, operation) ?? ok(null);
  },
});
