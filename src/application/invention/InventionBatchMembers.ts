import {
  isBootExpectFile,
  isBootSideFile,
} from "../../domain/invention/inventionBootTestCommand.js";
import { isBootCommand } from "../../domain/invention/inventionFlake.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { isTestDataFile } from "../../domain/invention/inventionTestData.js";
import {
  runnerCommand,
  type InventionTestRunner,
} from "../../domain/invention/inventionTestDiscovery.js";
import { ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { resolveTests } from "./InventionTestResolution.js";

const OPERATION = "reverify_invention";

/** One leaf of a batched round: the tests it covers and the command it would run alone. */
export type Member = {
  readonly id: string;
  readonly tests: readonly string[];
  readonly command: readonly string[];
};

const sameCommand = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((part, index) => part === b[index]);

const isExisting = (ledger: InventionLedger, id: string): boolean => {
  const decision = ledger.nodes[id]?.decision;
  return decision?.kind === "buildable" && decision.existing !== undefined;
};

/**
 * Batch only commands the configured runner produces for the recorded or discovered tests.
 * A boot command must run independently so its repeat policy gets real executions.
 */
const memberOf = async (
  context: InventionServiceContext,
  target: {
    ledger: InventionLedger;
    workspace: string;
    id: string;
    runner: InventionTestRunner;
  },
): Promise<Member | null> => {
  const { ledger, workspace, id, runner } = target;
  const build = ledger.nodes[id]?.build;
  const found =
    build == null
      ? await resolveTests(
          context,
          ledger,
          { workspace, node_id: id },
          OPERATION,
        )
      : ok({
          test_files: build.test_files.map(({ path }) => path),
          test_command: build.test_command,
        });
  if (!found.ok) return null;
  const { test_files: paths, test_command: command } = found.value;
  if (isBootCommand(command)) return null;
  if (paths.some((path) => isTestDataFile(path) && command.includes(path)))
    return null;
  const tests = paths.filter(
    (path) =>
      !isTestDataFile(path) && !isBootExpectFile(path) && !isBootSideFile(path),
  );
  if (tests.length === 0) return null;
  // Dispatch can record planned tests in plan order even when discovery sorted the command.
  const ordered = command.slice(-tests.length);
  const known = new Set(tests);
  if (
    new Set(ordered).size !== known.size ||
    !ordered.every((path) => known.has(path))
  )
    return null;
  return sameCommand(command, runnerCommand(runner, ordered))
    ? { id, tests: ordered, command }
    : null;
};

/** The run a batched leaf reports: exit 0 when all its test files passed. */
export const synthesized = (
  member: Member,
  outcomes: ReadonlyMap<string, "passed" | "failed">,
  durationMs: number,
): InventionTestRun => {
  const failed = member.tests.filter((t) => outcomes.get(t) === "failed");
  return {
    exit_code: failed.length === 0 ? 0 : 1,
    duration_ms: durationMs,
    timed_out: false,
    output_tail:
      failed.length === 0
        ? `batched run: ${member.tests.length} test file(s) passed`
        : `batched run: failed test files: ${failed.join(", ")}`,
    batched: true,
  };
};

/** The context whose `runTest` answers one leaf's own command (in the workspace) from the batched run. */
export const contextFor = (
  context: InventionServiceContext,
  workspace: string,
  member: Member,
  run: InventionTestRun,
): InventionServiceContext => {
  const { runTest } = context.probe;
  return {
    ...context,
    probe: {
      ...context.probe,
      runTest: (root, command, timeoutMs, signal) =>
        root === workspace && sameCommand(command, member.command)
          ? Promise.resolve(ok(run))
          : runTest(root, command, timeoutMs, signal),
    },
  };
};

/** Each leaf's test list and command; existing leaves and leaves with unknown tests are left out. */
export const membersOf = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  round: {
    workspace: string;
    batch: readonly string[];
    runner: InventionTestRunner;
  },
): Promise<Member[]> => {
  const members: Member[] = [];
  for (const id of round.batch) {
    if (isExisting(ledger, id)) continue;
    const member = await memberOf(context, {
      ledger,
      workspace: round.workspace,
      id,
      runner: round.runner,
    });
    // A leaf whose tests are unknown runs on its own; the others still batch.
    if (member !== null) members.push(member);
  }
  return members;
};
