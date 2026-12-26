import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import {
  referenceCitationCheck,
  referencePathOf,
  type InventionReference,
} from "../../domain/invention/inventionReferences.js";
import { compareUnicodeCodePoints } from "../../domain/unicodeCodePointOrder.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** How many reference files one planner brief lists. */
const BRIEF_LIMIT = 32;

interface ListedReferences {
  readonly paths: readonly string[];
  readonly measured: readonly InventionReference[];
}

/**
 * The listed paths under `refs/` in code point order and the requested measurements, or
 * undefined when the workspace cannot be listed: the probe has no `listFiles`
 * port, or the listing fails. Each file is measured on its own, so one that cannot be measured (deleted, over
 * the size limit, a link that leaves `refs/`) is left out and the others stay.
 */
const listedReferences = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
  measurePaths: (paths: readonly string[]) => readonly string[],
): Promise<ListedReferences | undefined> => {
  const { listFiles, measure } = context.probe;
  if (listFiles === undefined) return undefined;
  const listed = await listFiles.call(context.probe, workspace, operation);
  if (!listed.ok) return undefined;
  const paths = [
    ...new Set(listed.value.flatMap((path) => referencePathOf(path) ?? [])),
  ].sort(compareUnicodeCodePoints);
  const found = new Map<string, InventionReference>();
  for (const listedPath of measurePaths(paths)) {
    const measured = await measure.call(
      context.probe,
      workspace,
      [listedPath],
      operation,
    );
    const file = measured.ok ? measured.value[0] : undefined;
    if (file === undefined) continue;
    const path = referencePathOf(file.path);
    if (path === undefined) continue;
    const { sha256, loc } = file;
    if (!found.has(path)) found.set(path, { path, sha256, loc });
  }
  return { paths, measured: [...found.values()] };
};

/**
 * The workspace's reference files (the files under `refs/`) with their digests and line counts, in code
 * point order of their paths: the first `limit` of them, 32 unless the caller asks for more. Empty when the
 * probe cannot list files or the listing fails, and a file that cannot be measured is left out.
 * It never fails: a brief is not refused because references cannot be read.
 */
export const referencesOf = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
  limit = BRIEF_LIMIT,
): Promise<readonly InventionReference[]> => {
  const listed = await listedReferences(
    context,
    workspace,
    operation,
    (paths) => paths.slice(0, limit),
  );
  return listed?.measured ?? [];
};

/**
 * The citations of reference files in the ledger that do not hold, as limitation lines, checked against every
 * reference file of the workspace and not only the first 32. Empty when the workspace cannot be listed (no
 * `listFiles` port, a failed listing): a citation is not called missing because the files could not be read.
 */
export const citationProblemsOf = async (
  context: InventionServiceContext,
  workspace: string,
  ledger: InventionLedger,
  operation: string,
): Promise<string[]> => {
  const check = referenceCitationCheck(ledger);
  if (check === undefined) return [];
  const all = await listedReferences(context, workspace, operation, (paths) =>
    paths.filter((path) => check.digestPaths.has(path)),
  );
  return all === undefined ? [] : check.problems(all.measured, all.paths);
};

/** Advisory reference findings carried by workflows without affecting their verdict. */
export const referenceLimitationsOf = async (
  context: InventionServiceContext,
  workspace: string,
  ledger: InventionLedger,
  operation: string,
): Promise<{ reference_limitations?: string[] }> => {
  const lines = await citationProblemsOf(context, workspace, ledger, operation);
  return lines.length === 0 ? {} : { reference_limitations: lines };
};
