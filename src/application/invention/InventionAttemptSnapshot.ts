import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err } from "../../domain/result.js";
import type { FileSnapshot } from "./InventionRepairLeaf.js";
import type { InventionLedgerStore } from "./InventionServiceSupport.js";
import { messageOf } from "./InventionRunStart.js";

type WriteBrief = NonNullable<InventionLedgerStore["writeBrief"]>;

/** The last builder's files before tests or a rebuild can change the workspace again. */
interface Observed {
  readonly files: FileSnapshot;
  readonly created: ReadonlySet<string>;
  readonly currentTests: () => Promise<{
    tests: readonly string[];
    problem?: string;
  }>;
}

// The initial snapshot belongs to one repair or strengthening, across its retries.
const observed = new WeakMap<FileSnapshot, Observed>();

/** Release the prior snapshot for a retry only if its checks left the builder's files intact. */
export const attemptBrief =
  (original: FileSnapshot, write: WriteBrief): WriteBrief =>
  async (...args) => {
    const result = await write(...args);
    const held = observed.get(original);
    if (!result.ok || held === undefined) return result;
    const { tests, problem } = await held.currentTests();
    const reason =
      problem ?? (await rollbackPaths(original, [], tests)).problem;
    if (reason !== undefined)
      return err(new AnalysisInputError(args[3], { userMessage: reason }));
    observed.delete(original);
    return result;
  };

export const beforeChecks = (
  original: FileSnapshot,
  files: FileSnapshot,
  created: readonly string[],
  currentTests: Observed["currentTests"],
): void => {
  observed.set(original, { files, created: new Set(created), currentTests });
};

/** Only undo bytes still matching the builder's output and tests already present then. */
export const rollbackPaths = async (
  original: FileSnapshot,
  paths: readonly string[],
  tests: readonly string[],
): Promise<{
  paths: readonly string[];
  tests: readonly string[];
  problem?: string;
}> => {
  const held = observed.get(original);
  if (held === undefined) return { paths, tests };
  const later = await held.files.changed();
  if (!later.ok)
    return {
      paths: [],
      tests: [],
      problem: `IA could not check for later edits: ${messageOf(later.error)}`,
    };
  const keep = new Set(later.value);
  for (const test of tests) if (!held.created.has(test)) keep.add(test);
  if (keep.size === 0) return { paths, tests };
  return {
    paths: paths.filter((path) => !keep.has(path)),
    tests: tests.filter((path) => !keep.has(path)),
    problem: `IA left later edits in place: ${[...keep].sort().join(", ")}`,
  };
};
