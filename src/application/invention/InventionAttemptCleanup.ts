import {
  newFilesSince,
  scopeToTests,
} from "../../domain/invention/inventionAttemptFiles.js";
import { withBootExpects } from "../../domain/invention/inventionBootTestCommand.js";
import { colocatedTestPath } from "../../domain/invention/inventionColocatedTestPath.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { RepairSuspect } from "../../domain/invention/inventionRepairRequests.js";
import { rollbackPaths } from "./InventionAttemptSnapshot.js";
import { addedTestsOf } from "./InventionColocatedTests.js";
import type { HardenRun } from "./InventionHardenLeaf.js";
import { hardenPaths } from "./InventionHardenLeafStart.js";
import type { RepairState } from "./InventionRepairLeaf.js";
import { repairPaths } from "./InventionRepairLeafStart.js";
import { messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

type Attempt = HardenRun | RepairState;

const siteOf = (run: Attempt) =>
  "job" in run
    ? { workspace: run.job.workspace, operation: "harden_invention" }
    : { workspace: run.target.workspace, operation: "repair_invention" };

export const UNLISTED =
  "IA could not list the workspace's files, so files a builder created may remain.";

/** A listing establishes novelty only. An absent baseline never authorizes removal. */
export const createdSince = async (
  run: Attempt,
): Promise<readonly string[] | null> => {
  if (run.before === undefined) return [];
  const { workspace, operation } = siteOf(run);
  const now = await run.context.probe.listFiles?.(workspace, operation);
  return now?.ok === true ? newFilesSince(run.before, now.value) : null;
};

/** Repair recognizes the canonical test of each suspect source, including boot pairs. */
export const testPathsOf = (suspect: RepairSuspect): ReadonlySet<string> =>
  new Set(
    withBootExpects(
      suspect.files.flatMap((file) => colocatedTestPath(file) ?? []),
    ),
  );

const claimsOf = (run: Attempt, created: readonly string[]) => {
  if ("target" in run) {
    const { suspects } = run.target;
    return {
      nodes: suspects.map((suspect) => suspect.node_id),
      tests: suspects.flatMap((suspect) => [...testPathsOf(suspect)]),
    };
  }
  const id = run.job.node_id;
  const added = addedTestsOf(run.original.nodes[id], created);
  return { nodes: [id], tests: withBootExpects(added) };
};

/** Keep unknown writes intact and make the reason visible on the leaf's result. */
export const attemptTests = async (
  run: Attempt,
  current: InventionLedger | undefined,
): Promise<{ tests: string[]; problem?: string }> => {
  const created = await createdSince(run);
  if (created === null) return { tests: [], problem: UNLISTED };
  const { tests, unattributed } =
    current === undefined
      ? { tests: [], unattributed: created }
      : scopeToTests(created, {
          original: run.original,
          current,
          ...claimsOf(run, created),
        });
  if (unattributed.length === 0) return { tests };
  const problem = `IA left unattributed files in place: ${unattributed.join(", ")}`;
  return { tests, problem };
};

export const remembered = (run: Attempt): readonly string[] => {
  if ("target" in run) return repairPaths(run.target);
  const build = run.original.nodes[run.job.node_id]?.build;
  return build == null ? run.sources : hardenPaths(build).paths;
};

const removeTests = async (
  run: Attempt,
  tests: readonly string[],
  problems: string[],
): Promise<readonly string[]> => {
  if (tests.length === 0) return [];
  const { workspace, operation } = siteOf(run);
  const removed = await run.context.probe.removeFiles?.(
    workspace,
    tests,
    operation,
  );
  if (removed?.ok === true) return removed.value;
  const why =
    removed === undefined
      ? "this IA cannot remove files"
      : messageOf(removed.error);
  problems.push(
    `IA could not remove the new files ${tests.join(", ")}: ${why}`,
  );
  return [];
};

/** Restore only this job's snapshot paths. Never delete on a stale ledger alone. */
export const undoAttempt = async (run: Attempt) => {
  const { workspace, operation } = siteOf(run);
  const problems: string[] = [];
  const loaded = await loadInventionLedger(
    run.context.store,
    workspace,
    operation,
  );
  if (!loaded.ok)
    problems.push(
      `IA could not read the ledger for clean-up: ${messageOf(loaded.error)}`,
    );
  const current = loaded.ok ? loaded.value : undefined;
  const { tests, problem } = await attemptTests(run, current);
  if (problem !== undefined) problems.push(problem);
  const rollback = await rollbackPaths(run.snapshot, remembered(run), tests);
  if (rollback.problem !== undefined) problems.push(rollback.problem);
  const back = await run.snapshot.restore(rollback.paths);
  if (!back.ok) {
    const what = "job" in run ? "the leaf's files" : "the files";
    problems.push(`IA could not put ${what} back: ${messageOf(back.error)}`);
  }
  const restored = back.ok ? back.value : [];
  const removed = await removeTests(run, rollback.tests, problems);
  return { current, restored, removed, problems };
};
