import {
  bootSideFileAnchor,
  bootSideFiles,
  impliedBootFiles,
} from "./inventionBootTestCommand.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";

const normalize = (path: string): string => path.replace(/^(?:\.\/)+/u, "");

/** The files in `after` that are not in `before`, sorted and unique. */
export const newFilesSince = (
  before: readonly string[],
  after: readonly string[],
): string[] => {
  const known = new Set(before.map(normalize));
  return [...new Set(after.map(normalize))]
    .filter((path) => !known.has(path))
    .sort();
};

/** The paths, then the kernel boot test files they and the test command imply. */
const withBootFiles = (
  paths: readonly string[],
  command?: readonly string[],
): string[] => [...paths, ...impliedBootFiles(paths, command)];

/** What a node's decision claims: its planned files and the boot test files of them and of its test command. */
const decidedFiles = (node: InventionNode): string[] => {
  const { decision } = node;
  if (decision?.kind === "buildable")
    return withBootFiles(
      (decision.files ?? []).map(normalize),
      decision.test_command,
    );
  return decision?.kind === "split"
    ? impliedBootFiles([], decision.test_command)
    : [];
};

/** What a node's build recorded: its files and test files, and the boot test files of them and of its command. */
const builtFiles = (node: InventionNode): string[] => {
  const { build } = node;
  const recorded = [...(build?.files ?? []), ...(build?.test_files ?? [])];
  return withBootFiles(
    recorded.map((file) => normalize(file.path)),
    build?.test_command,
  );
};

/**
 * The planned files of a buildable node, then the kernel boot test files they and its decision's
 * test command imply (`arch/x.c` brings `tests/boot_x.c` and `tests/boot_x.expect`); normalised and
 * unique. Empty for any other node. These are the files a leaf in flight may write.
 */
export const plannedWithBootFiles = (
  ledger: InventionLedger,
  nodeId: string,
): string[] => {
  const node = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : undefined;
  return node?.decision?.kind === "buildable"
    ? [...new Set(decidedFiles(node))]
    : [];
};

/**
 * Every path a node owns: the files of any node's decision, build files and build test files, and
 * the kernel boot test files and optional side files those paths and test commands imply. The
 * failing leaf's own planned files and decision command are left out, because its decision is about
 * to be replaced.
 */
export const ownedFiles = (
  ledger: InventionLedger,
  failing?: string,
  except?: ReadonlySet<string>,
): ReadonlySet<string> => {
  const owned = new Set<string>();
  for (const [id, node] of Object.entries(ledger.nodes)) {
    if (except?.has(id)) continue;
    const decided = id === failing ? [] : decidedFiles(node);
    const paths = [...decided, ...builtFiles(node)];
    for (const path of [...paths, ...bootSideFiles(paths)]) owned.add(path);
  }
  return owned;
};

/**
 * A repair or strengthening can create only its own tests. A resubmission can
 * record those tests during an attempt. Preserve other nodes' claims from both
 * the original and the current ledger, even if a test matches by name.
 */
export const scopeToTests = (
  created: readonly string[],
  scope: {
    readonly original: InventionLedger;
    readonly current: InventionLedger;
    readonly nodes: readonly string[];
    readonly tests: readonly string[];
  },
): { tests: string[]; unattributed: string[] } => {
  const tests: string[] = [];
  const unattributed: string[] = [];
  if (created.length === 0) return { tests, unattributed };
  const expected = new Set(scope.tests.map(normalize));
  const participants = new Set(scope.nodes);
  const ledgers = new Set([scope.original, scope.current]);
  const others = [...ledgers].map((ledger) =>
    ownedFiles(ledger, undefined, participants),
  );
  const known = [...ledgers].map((ledger) => ownedFiles(ledger));
  for (const path of created) {
    if (expected.has(path)) {
      if (others.some((paths) => claimsPath(paths, path)))
        unattributed.push(path);
      else tests.push(path);
    } else if (!known.some((paths) => claimsPath(paths, path))) {
      unattributed.push(path);
    }
  }
  return { tests, unattributed };
};

/** Of the files an attempt created, those no node owns, sorted. */
export const unownedCreated = (
  created: readonly string[],
  owned: ReadonlySet<string>,
): string[] =>
  [...new Set(created.map(normalize))]
    .filter((path) => !claimsPath(owned, path))
    .sort();

/** A default frame ownership path also covers that boot test's named frames. */
const claimsPath = (paths: ReadonlySet<string>, path: string): boolean => {
  if (paths.has(path)) return true;
  const anchor = bootSideFileAnchor(path);
  return anchor !== undefined && paths.has(anchor);
};

/**
 * A plan claims its exact paths and the boot inputs those paths and its command imply.
 * Even a serial builder shares the workspace. Another leaf's claims take precedence.
 */
export const scopeToPlanned = (
  candidates: readonly string[],
  plan: {
    readonly own: readonly string[];
    readonly rivals: readonly string[];
    /** The leaf's decided test command, when the caller has it. */
    readonly command?: readonly string[];
  },
): { removable: string[]; unattributed: string[] } => {
  const own = plan.own.map(normalize);
  const claimed = new Set([
    ...withBootFiles(own, plan.command),
    ...bootSideFiles(own, plan.command),
  ]);
  const rivalPaths = plan.rivals.map(normalize);
  const rivals = new Set([...rivalPaths, ...bootSideFiles(rivalPaths)]);
  const removable: string[] = [];
  const unattributed: string[] = [];
  for (const path of [...new Set(candidates.map(normalize))].sort()) {
    if (claimsPath(rivals, path)) continue;
    (claimsPath(claimed, path) ? removable : unattributed).push(path);
  }
  return { removable, unattributed };
};
