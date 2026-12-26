import { posix } from "node:path";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  IMPORT_MARKER,
  importProviders,
  importSetsFor,
  MAX_IMPORTS,
  type InventionImportSet,
} from "../../domain/invention/inventionImports.js";
import type { ImportBrief } from "../../domain/invention/inventionImportsBrief.js";
import {
  IMPORTS_DIR,
  isImportPath,
} from "../../domain/invention/inventionImportsSource.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { NestedLeaf } from "../../domain/invention/inventionNested.js";
import { err, ok, type Result } from "../../domain/result.js";
import { compareUnicodeCodePoints } from "../../domain/unicodeCodePointOrder.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  nestedChildFolder,
  nestedChildLedger,
} from "./InventionNestedChildFolder.js";
import { messageOf } from "./InventionRunStart.js";

const OPERATION = "invent";
const NO_PORT = "this IA server cannot write imports";
/** Most header files read, and most signatures shown, for one import in a planner brief. */
const HEADERS = 24;
const SIGNATURES = 40;

/** One import to write: its name, the absolute folder of the nested invention it copies, and the files to copy with their paths from that folder. */
interface ImportCopy {
  readonly name: string;
  readonly from: string;
  readonly files: readonly string[];
}

/** Probe port that writes the imports of a nested invention. */
export interface InventionImportPorts {
  /** Write each set as copies under `imports/<name>/` of the workspace, remove what a set no longer lists, and return the workspace paths written or removed. */
  readonly materializeImports?: (
    workspace: string,
    sets: readonly ImportCopy[],
    operation: string,
  ) => Promise<Result<readonly string[], AnalysisError>>;
}

/** What a sync left: the names of the imports the nested invention has now, and the paths of its workspace that were written or removed. */
interface Synced {
  readonly imports: readonly string[];
  readonly written: readonly string[];
}

/** The probe seen with its import port, which a probe may lack; the same object is returned. */
const importPorts = (
  probe: InventionBuildProbe,
): InventionBuildProbe & InventionImportPorts =>
  probe as InventionBuildProbe & InventionImportPorts;

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** The sets as the port takes them: each with the absolute folder of its provider. */
const copiesOf = async (
  context: InventionServiceContext,
  workspace: string,
  sets: readonly InventionImportSet[],
): Promise<Result<ImportCopy[], string>> => {
  const copies: ImportCopy[] = [];
  for (const { name, from, files } of sets) {
    const folder = await nestedChildFolder(context, workspace, from, false);
    if (!folder.ok) return err(oneLine(messageOf(folder.error)));
    if (folder.value === null) return err(`${from} has no folder`);
    const paths = files.map((file) => file.path);
    copies.push({ name, from: folder.value, files: paths });
  }
  return ok(copies);
};

/**
 * Write the imports of one nested leaf of the parent: the built files of every nested leaf
 * upstream of it, copied under `imports/<name>/` of its folder, which is made when it is missing.
 * A leaf with no nested leaf upstream gives two empty lists and calls no port. The error is one
 * line of text: why a provider cannot be imported now (its ledger is missing or not complete, its
 * folder gives no import name), that this server has no port for it, or the port's own message.
 * The ledgers of the providers are only read, and no lock is taken. Call it before the nested
 * invention is built or pinned, while no builder runs in its folder.
 */
export const syncImports = async (
  context: InventionServiceContext,
  target: {
    readonly workspace: string;
    readonly ledger: InventionLedger;
    readonly leaf: NestedLeaf;
  },
): Promise<Result<Synced, string>> => {
  const { workspace, ledger, leaf } = target;
  const providers = importProviders(ledger, leaf.node_id);
  if (providers.length === 0) return ok({ imports: [], written: [] });
  const children = new Map<string, InventionLedger>();
  for (const { path } of providers) {
    const child = await nestedChildLedger(context, workspace, path);
    if (child !== null) children.set(path, child);
  }
  const sets = importSetsFor(ledger, leaf.node_id, children);
  if (!sets.ok) return sets;
  const { materializeImports } = importPorts(context.probe);
  if (materializeImports === undefined) return err(NO_PORT);
  const copies = await copiesOf(context, workspace, sets.value);
  if (!copies.ok) return copies;
  const made = await nestedChildFolder(context, workspace, leaf.path, true);
  if (!made.ok) return err(oneLine(messageOf(made.error)));
  if (made.value === null) return err(`${leaf.path} could not be made`);
  const done = await materializeImports(made.value, copies.value, OPERATION);
  if (!done.ok) return err(oneLine(messageOf(done.error)));
  const imports = copies.value.map((copy) => copy.name);
  return ok({ imports, written: done.value });
};

/** The signatures the headers among the files declare, when the probe can read source; none when it cannot or the read fails. */
const signaturesOf = async (
  context: InventionServiceContext,
  workspace: string,
  files: readonly string[],
  operation: string,
): Promise<string[]> => {
  const { describeSource } = context.probe;
  const headers = files.filter((file) => file.endsWith(".h"));
  if (describeSource === undefined || headers.length === 0) return [];
  const described = await describeSource.call(
    context.probe,
    workspace,
    headers.slice(0, HEADERS),
    operation,
  );
  if (!described.ok) return [];
  return described.value
    .flatMap((file) => file.exports.map((entry) => entry.signature))
    .slice(0, SIGNATURES);
};

/**
 * The imports of a workspace as a planner brief shows them: one entry per folder under `imports/`,
 * in code point order of the names, with its files (paths from the workspace root, the marker left
 * out) and the signatures of its `.h` files. Empty when the probe cannot list files or the listing
 * fails: a brief is not refused because the imports cannot be read.
 */
export const importsForBrief = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
): Promise<ImportBrief[]> => {
  const { listFiles } = context.probe;
  if (listFiles === undefined) return [];
  const listed = await listFiles.call(context.probe, workspace, operation);
  if (!listed.ok) return [];
  const folders = new Map<string, string[]>();
  for (const path of listed.value.map((file) => posix.normalize(file))) {
    const name = path.split("/")[1];
    if (name === undefined || !isImportPath(path)) continue;
    if (path === `${IMPORTS_DIR}/${name}/${IMPORT_MARKER}`) continue;
    folders.set(name, [...(folders.get(name) ?? []), path]);
  }
  const names = [...folders.keys()].sort(compareUnicodeCodePoints);
  const briefs: ImportBrief[] = [];
  for (const name of names.slice(0, MAX_IMPORTS)) {
    const files = (folders.get(name) ?? []).sort(compareUnicodeCodePoints);
    const shown = await signaturesOf(context, workspace, files, operation);
    briefs.push({
      name,
      files,
      ...(shown.length > 0 && { signatures: shown }),
    });
  }
  return briefs;
};
