import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import {
  isUnintegratedSplit,
  passingBuildId,
} from "../../domain/invention/inventionStatus.js";
import {
  colocatedIndex,
  colocatedTestsFrom,
  type ColocatedIndex,
} from "../../domain/invention/inventionColocatedIndex.js";
import {
  isBootTestData,
  withBootExpects,
} from "../../domain/invention/inventionBootTestCommand.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import { isTestDataFile } from "../../domain/invention/inventionTestData.js";
import {
  isTestFile,
  type InventionTestRunner,
} from "../../domain/invention/inventionTestDiscovery.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import { existingSourceOfNode } from "./InventionExistingBuild.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  submissionFor,
  withPresentBootInputs,
  type Shape,
} from "./InventionReverifySubmission.js";
import type { InventionLedgerStore } from "./InventionServiceSupport.js";
import { discoveredTests } from "./InventionTestResolution.js";

const OPERATION = "reverify_invention";

/** Colocated test files that exist now but are not among a leaf's recorded test files, by node id. */
export type NewColocatedTests = ReadonlyMap<string, readonly string[]>;

/**
 * The colocated tests of one leaf's files that are in `listed` (the workspace's test files) but not
 * among its recorded test files; none for a node without a recorded, passing, rebuilt-from-files build.
 */
export const addedTestsOf = (
  node: InventionNode | undefined,
  listed: readonly string[],
): readonly string[] => {
  const build = node?.build;
  if (node === undefined || build == null || passingBuildId(node) === null)
    return [];
  if (build.pin !== undefined || existingSourceOfNode(node) !== undefined)
    return [];
  if (isUnintegratedSplit(node)) return [];
  const recorded = new Set(build.test_files.map((file) => file.path));
  return colocatedTestsFrom(
    indexOf(listed),
    build.files.map((file) => file.path),
  ).filter((path) => !recorded.has(path));
};

// One index per test listing: reverify's memoized listTests hands every leaf the same array.
const indexes = new WeakMap<readonly string[], ColocatedIndex>();
const indexOf = (listed: readonly string[]): ColocatedIndex => {
  const known = indexes.get(listed);
  if (known !== undefined) return known;
  const index = colocatedIndex(listed);
  indexes.set(listed, index);
  return index;
};

/**
 * For each leaf with a recorded, passing build, the colocated tests of its files that exist in the
 * workspace now and are not in its recorded test files. One `listTests` call for the whole ledger.
 */
export const newColocatedTests = async (
  probe: Pick<InventionBuildProbe, "listTests">,
  workspace: string,
  ledger: InventionLedger,
): Promise<NewColocatedTests> => {
  const found = new Map<string, readonly string[]>();
  if (probe.listTests === undefined) return found;
  const listed = await probe.listTests(workspace, OPERATION);
  if (!listed.ok) return found;
  for (const [id, node] of Object.entries(ledger.nodes)) {
    const added = addedTestsOf(node, listed.value);
    if (added.length > 0) found.set(id, added);
  }
  return found;
};

/** The command with a tail of exactly `old` replaced by `next`; unchanged when it does not end that way. */
export const withTestTail = (
  command: readonly string[],
  old: readonly string[],
  next: readonly string[],
): string[] => {
  const head = command.length - old.length;
  const ends =
    old.length > 0 &&
    head >= 0 &&
    old.every((path, index) => command[head + index] === path);
  return ends ? [...command.slice(0, head), ...next] : [...command];
};

const sameWords = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((word, index) => word === b[index]);

const isOptionalInput = (path: string): boolean =>
  isTestDataFile(path) || isBootTestData(path);

/**
 * The command discovery gives the leaf for `next`, when discovery also built the recorded command:
 * it equals what the workspace runner gives the leaf's files and its recorded tests `old`, taken in
 * recorded order or in sorted order. Undefined for any other command (a node's own, a caller's),
 * which keeps its words. Only test files are command words: a recorded expect file is skipped on
 * both sides.
 */
const rediscovered = (
  submission: SubmitInventionBuildInput,
  runner: InventionTestRunner | undefined,
  old: readonly string[],
  next: readonly string[],
): string[] | undefined => {
  const recorded = submission.test_command;
  if (runner === undefined || recorded === undefined) return undefined;
  const files = [...submission.files, ...submission.edited_files];
  const commandFor = (tests: readonly string[]): string[] | undefined =>
    discoveredTests(runner, files, tests)?.test_command;
  const kept = old.filter(isTestFile);
  const added = next.filter((path) => isTestFile(path) && !old.includes(path));
  // Discovery sorts its tests, but a dispatched build records the planned tests first, in plan order.
  for (const base of [kept, kept.toSorted()]) {
    const before = commandFor(base);
    if (before !== undefined && sameWords(recorded, before))
      return commandFor([...base, ...added]);
  }
  return undefined;
};

/**
 * A resubmission of a recorded build with the new colocated tests added to its test files and its
 * command. An added kernel boot test brings its expect file, which is recorded and never a command
 * word. With the workspace `runner`, a command that discovery built is built again over all the
 * tests, so a boot test added to a leaf whose command is `make test tests/test_y.c` becomes a
 * `make boot TEST=y` step of a chain and not a host goal. Any other command, and every command
 * without a runner, can extend a matching test-file tail. Test data and boot side files are part
 * of that tail only when the recorded command names them.
 */
export const withAddedTests = (
  submission: SubmitInventionBuildInput,
  added: readonly string[],
  runner?: InventionTestRunner,
): SubmitInventionBuildInput => {
  if (added.length === 0) return submission;
  const old = submission.test_files ?? [];
  const fresh = added.filter((path) => !old.includes(path));
  const next = [...old, ...fresh];
  const command = submission.test_command;
  const test_files = [...new Set([...next, ...withBootExpects(fresh)])];
  if (command === undefined) return { ...submission, test_files };
  const discovered = rediscovered(submission, runner, old, next);
  if (discovered !== undefined)
    return { ...submission, test_files, test_command: discovered };
  // A recording with only verification data has no runnable test tail to extend.
  if (old.every(isOptionalInput)) return { ...submission, test_files };
  const tail = (paths: readonly string[]) =>
    paths.filter((path) => !isOptionalInput(path) || command.includes(path));
  return {
    ...submission,
    test_files,
    test_command: withTestTail(command, tail(old), tail(next)),
  };
};

/** The workspace's test runner; undefined when the context has no store that reads the config, or the config declares none. */
const runnerOf = async (
  context: { readonly store?: Pick<InventionLedgerStore, "readConfig"> },
  workspace: string,
): Promise<InventionTestRunner | undefined> => {
  const config = await context.store?.readConfig?.(workspace, OPERATION);
  return config?.ok === true ? config.value.test_runner : undefined;
};

/** What reverify submits for a node: its recorded build plus any new colocated tests. */
export const reverifySubmission = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  nodeId: string,
  request: Shape,
): Promise<SubmitInventionBuildInput> => {
  // Only this node: scanning the whole ledger for every submission made self-adoption twice as slow.
  const { listTests } = context.probe;
  const listed =
    listTests === undefined
      ? undefined
      : await listTests(request.workspace, OPERATION);
  const added =
    listed?.ok === true ? addedTestsOf(ledger.nodes[nodeId], listed.value) : [];
  const decision = ledger.nodes[nodeId]?.decision;
  const submission = await withPresentBootInputs(
    context.probe,
    submissionFor(ledger, nodeId, request),
    decision?.kind === "buildable" ? decision.files : undefined,
  );
  if (added.length === 0) return submission;
  // The config is read only for a leaf that gained tests; every other leaf replays its build as recorded.
  const runner = await runnerOf(context, request.workspace);
  return withAddedTests(submission, added, runner);
};
