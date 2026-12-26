import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import {
  isExclusiveRun,
  type InventionTestRunner,
} from "../../domain/invention/inventionTestDiscovery.js";
import {
  relativeTo,
  testFileOutcomes,
} from "../../domain/invention/inventionTestReports.js";
import { compositeKey } from "../../domain/unicodeCodePointOrder.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  contextFor,
  membersOf,
  synthesized,
  type Member,
} from "./InventionBatchMembers.js";

const OPERATION = "reverify_invention";

/** Outcomes of one batched run: each test file's result and the run's duration. */
export interface BatchCache {
  readonly outcomes: ReadonlyMap<string, "passed" | "failed">;
  readonly duration_ms: number;
}

type Scope = {
  readonly ledger: InventionLedger;
  readonly batch: readonly string[];
  readonly workspace: string;
  readonly timeout_ms: number;
};

const batchRunner = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<InventionTestRunner | undefined> => {
  const config = await context.store.readConfig?.(workspace, OPERATION);
  const runner = config?.ok ? config.value.test_runner : undefined;
  return runner?.batch === undefined ? undefined : runner;
};

/** Run one command for the members' test files and read each file's outcome; null when unusable. */
const runBatch = async (
  context: InventionServiceContext,
  runner: InventionTestRunner,
  scope: { members: readonly Member[]; workspace: string; timeout_ms: number },
  signal?: AbortSignal,
): Promise<BatchCache | null> => {
  const { runReport } = context.probe;
  if (runReport === undefined || runner.batch === undefined) return null;
  const tests = [...new Set(scope.members.flatMap((m) => m.tests))].sort();
  const ran = await runReport(
    scope.workspace,
    // Report flags go before the test files: some runners (node --test) ignore flags after them.
    [
      ...(runner.batch.command ?? runner.command),
      ...runner.batch.args,
      ...tests,
    ],
    scope.timeout_ms,
    signal,
  );
  if (!ran.ok || ran.value.report === null || ran.value.run.timed_out)
    return null;
  const outcomes = new Map<string, "passed" | "failed">();
  for (const [name, outcome] of testFileOutcomes(
    runner.batch.format,
    ran.value.report,
  ))
    outcomes.set(relativeTo(scope.workspace, name), outcome);
  return { outcomes, duration_ms: ran.value.run.duration_ms };
};

/**
 * One exclusive run per runner prefix for the exclusive members' tests together. It needs no
 * report: when the combined run passes, every file in it passed; otherwise nothing is cached
 * and each leaf runs alone. Exclusive means "not beside another run", which one run respects.
 */
const runExclusive = async (
  context: InventionServiceContext,
  lone: readonly Member[],
  scope: { workspace: string; timeout_ms: number },
  signal?: AbortSignal,
): Promise<BatchCache | null> => {
  const groups = new Map<
    string,
    { prefix: readonly string[]; members: Member[] }
  >();
  for (const member of lone) {
    const prefix = member.command.slice(
      0,
      member.command.length - member.tests.length,
    );
    const key = compositeKey(prefix);
    const group = groups.get(key) ?? { prefix, members: [] };
    group.members.push(member);
    groups.set(key, group);
  }
  const outcomes = new Map<string, "passed" | "failed">();
  let duration = 0;
  for (const { prefix, members } of groups.values()) {
    if (members.length < 2) continue;
    const tests = [...new Set(members.flatMap((m) => m.tests))].sort();
    const ran = await context.probe.runTest(
      scope.workspace,
      [...prefix, ...tests],
      scope.timeout_ms,
      signal,
    );
    if (!ran.ok || ran.value.exit_code !== 0 || ran.value.timed_out) continue;
    for (const test of tests) outcomes.set(test, "passed");
    duration = Math.max(duration, ran.value.duration_ms);
  }
  return outcomes.size === 0 ? null : { outcomes, duration_ms: duration };
};

const merged = (...caches: (BatchCache | null)[]): BatchCache | undefined => {
  const present = caches.filter((c) => c !== null);
  if (present.length === 0) return undefined;
  return {
    outcomes: new Map(present.flatMap((c) => [...c.outcomes])),
    duration_ms: Math.max(...present.map((c) => c.duration_ms)),
  };
};

/**
 * One batched run for every pending leaf of a reverify call, plus one combined run for the
 * exclusive ones. Nothing changes the workspace while reverify rebuilds, so test outcomes do
 * not depend on build order: later rounds read them from this cache instead of waiting.
 */
export const prerunBatch = async (
  context: InventionServiceContext,
  scope: Scope,
  signal?: AbortSignal,
): Promise<BatchCache | undefined> => {
  const runner = await batchRunner(context, scope.workspace);
  if (runner === undefined || scope.batch.length < 2) return undefined;
  const all = await membersOf(context, scope.ledger, { ...scope, runner });
  const shared = all.filter((m) => !isExclusiveRun(runner, m.command));
  const lone = all.filter((m) => isExclusiveRun(runner, m.command));
  const main =
    shared.length < 2
      ? null
      : await runBatch(context, runner, { ...scope, members: shared }, signal);
  return merged(main, await runExclusive(context, lone, scope, signal));
};

/** Per-leaf contexts whose test run comes from the cache or one batched run for the round. */
export const batchedContexts = async (
  context: InventionServiceContext,
  round: Scope,
  signal?: AbortSignal,
  cache?: BatchCache,
): Promise<Map<string, InventionServiceContext>> => {
  const contexts = new Map<string, InventionServiceContext>();
  if (context.probe.runReport === undefined) return contexts;
  const runner = await batchRunner(context, round.workspace);
  if (runner === undefined) return contexts;
  const members = await membersOf(context, round.ledger, { ...round, runner });
  const fill = (from: BatchCache, list: readonly Member[]) => {
    for (const member of list)
      if (member.tests.every((t) => from.outcomes.has(t)))
        contexts.set(
          member.id,
          contextFor(
            context,
            round.workspace,
            member,
            synthesized(member, from.outcomes, from.duration_ms),
          ),
        );
  };
  // The cache answers exclusive members too; a fresh round batch takes only shared ones.
  if (cache !== undefined) fill(cache, members);
  const rest = members.filter(
    (m) => !contexts.has(m.id) && !isExclusiveRun(runner, m.command),
  );
  if (rest.length < 2) return contexts;
  const ran = await runBatch(
    context,
    runner,
    { ...round, members: rest },
    signal,
  );
  if (ran !== null) fill(ran, rest);
  return contexts;
};
