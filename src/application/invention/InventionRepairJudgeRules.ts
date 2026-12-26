import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { RepairSuspect } from "../../domain/invention/inventionRepairRequests.js";
import { attemptTests, testPathsOf } from "./InventionAttemptCleanup.js";
import type { RepairState } from "./InventionRepairLeaf.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import { messageOf } from "./InventionRunStart.js";

const OPERATION = "repair_invention";

/** One builder run came to this, once IA put the repair's rules in force. */
export interface Judged {
  /** Why the attempt failed; null when the repair held. */
  readonly failed: string | null;
  /** True when no further attempt may run: IA could not put the rules in force, or the builder ended cleanly having changed nothing. */
  readonly halt?: true;
  /** The ids of the changed suspects. */
  readonly changed: readonly string[];
  /** Their changed and new test files. */
  readonly testsAdded: readonly string[];
  /** The suspects changed with no new failing test, possible only without `require_red`. */
  readonly untested: readonly string[];
  /** The files IA put back while judging. */
  readonly restored: readonly string[];
  /** The new files IA removed while judging. */
  readonly removed: readonly string[];
}

/** The lists of a judgement that ends before the suspects were judged. */
export const NO_LISTS = { changed: [], testsAdded: [], untested: [] } as const;

/** A judgement that ends the attempts: why it failed and what IA put back and removed. */
export const halted = (
  failed: string,
  restored: readonly string[] = [],
  removed: readonly string[] = [],
): Judged => ({ failed, halt: true, ...NO_LISTS, restored, removed });

/** The ledger and the changed suspects after the file rules, with what IA put back and removed. */
export interface Enforced {
  readonly ledger: InventionLedger;
  readonly changed: readonly RepairSuspect[];
  readonly changedFiles: ReadonlySet<string>;
  readonly created: readonly string[];
  readonly restored: readonly string[];
  readonly removed: readonly string[];
}

/** The files created since the builder first ran that are the colocated test of one of the suspect's sources. */
export const createdTestsOf = (
  suspect: RepairSuspect,
  created: readonly string[],
): string[] => {
  const paths = testPathsOf(suspect);
  return created.filter((path) => paths.has(path));
};

/** The suspects a builder changed: one of their files or tests differs from the snapshot, or a new colocated test of them exists. */
const changedSuspectsOf = (
  suspects: readonly RepairSuspect[],
  changedFiles: ReadonlySet<string>,
  created: readonly string[],
): RepairSuspect[] =>
  suspects.filter((suspect) => {
    const own = testPathsOf(suspect);
    return (
      suspect.files.some((file) => changedFiles.has(file)) ||
      suspect.test_files.some((file) => changedFiles.has(file)) ||
      created.some((path) => own.has(path))
    );
  });

/** The changed and new test files of the changed suspects, unique and sorted. */
export const testsAddedOf = (
  suspects: readonly RepairSuspect[],
  rules: Enforced,
): string[] => {
  const added = new Set<string>();
  for (const suspect of suspects) {
    for (const path of suspect.test_files)
      if (rules.changedFiles.has(path)) added.add(path);
    for (const path of createdTestsOf(suspect, rules.created)) added.add(path);
  }
  return [...added].sort();
};

/** Restore the target's tests first and refuse to credit or delete unclaimed writes. */
export const enforce = async (
  state: RepairState,
): Promise<Enforced | Judged> => {
  const { context, snapshot, target } = state;
  const loaded = await loadInventionLedger(
    context.store,
    target.workspace,
    OPERATION,
  );
  if (!loaded.ok) return halted(messageOf(loaded.error));
  const back = await snapshot.restore(target.test_files);
  if (!back.ok)
    return halted(`IA could not put the files back: ${messageOf(back.error)}`);
  const { tests: created, problem } = await attemptTests(state, loaded.value);
  if (problem !== undefined) return halted(problem, back.value);
  const compared = await snapshot.changed();
  if (!compared.ok)
    return halted(
      `IA could not compare the files: ${messageOf(compared.error)}`,
      back.value,
    );
  const changedFiles = new Set(compared.value);
  return {
    ledger: loaded.value,
    changed: changedSuspectsOf(target.suspects, changedFiles, created),
    changedFiles,
    created,
    restored: back.value,
    removed: [],
  };
};
