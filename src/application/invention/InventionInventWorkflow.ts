import type { InventInput } from "../../domain/invention/inventionInventRequests.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { stallToWaitOut } from "../../domain/invention/inventionRunFault.js";
import { loadCosts } from "./InventionInventCosts.js";
import { finishInvent } from "./InventionInventFinal.js";
import { nestedWork } from "./InventionInventNested.js";
import { runRound } from "./InventionInventRound.js";
import { workStops } from "./InventionInventStops.js";
import { configureForInvent } from "./InventionInventSetup.js";
import { baselineOf } from "./InventionInventSweep.js";
import {
  budgetBlocked,
  budgetReached,
  pendingOf,
  type Tally,
} from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { NestedRunScope } from "./InventionNestedChild.js";
import { progressFor } from "./InventionProgress.js";
import { waitForRetry } from "./InventionRunFaults.js";
import { recordRound } from "./InventionRunJournal.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const OPERATION = "invent";
const MS_PER_MINUTE = 60_000;

type Outcome = ReturnType<typeof finishInvent>;
type WaitSeams = Pick<Parameters<typeof waitForRetry>[1], "sleep" | "now">;
type Mark = Parameters<typeof recordRound>[3];

/** Only this round's stalls can justify waiting. An earlier recovered stall must never clear a later stop. */
const retryRound = async (
  context: InventionServiceContext,
  tally: Tally,
  since: Mark,
  options: {
    readonly minutes: number | undefined;
    readonly signal: AbortSignal | undefined;
    readonly wait: WaitSeams;
  },
): Promise<boolean> => {
  const { minutes, signal, wait } = options;
  if (minutes === undefined) return false;
  const stall = stallToWaitOut([
    ...tally.planned.slice(since.planned),
    ...tally.dispatched.slice(since.dispatched),
  ]);
  if (stall === undefined) return false;
  progressFor(context, OPERATION)("waiting", 0, 1);
  const waited = await waitForRetry(stall, {
    maxWaitMs: minutes * MS_PER_MINUTE,
    ...(signal !== undefined && { signal }),
    ...wait,
  });
  if (waited) delete tally.notStarted;
  return waited;
};

/** Start or resume an invention, then plan and build in rounds until complete or stuck, and verify. */
export const inventInWorkspace = async (
  context: InventionServiceContext,
  request: InventInput,
  signal?: AbortSignal,
  options: WaitSeams & {
    readonly depth?: number;
    readonly journalIssues?: Set<string>;
  } = {},
): Outcome => {
  const { depth = 0, journalIssues = new Set<string>(), ...wait } = options;
  const { workspace } = request;
  const existing = await context.store.read(workspace, OPERATION);
  if (!existing.ok) return existing;
  if (existing.value === null) {
    const started = await startInWorkspace(context, request);
    if (!started.ok) return started;
  }
  const configured = await configureForInvent(context, request);
  if (!configured.ok) return configured;
  const tally: Tally = {
    planned: [],
    dispatched: [],
    journalIssues,
    refusals: new Map(),
    replans: {
      previous: new Map(),
      counts: new Map(),
      baseline: await baselineOf(context, workspace),
    },
    cancelled: false,
    ...(request.max_usd !== undefined && { maxUsd: request.max_usd }),
    ...(await loadCosts(context, workspace)),
  };
  const nested: NestedRunScope = {
    depth,
    ...(signal !== undefined && { signal }),
    invent: (child, input, abort, level = depth + 1) =>
      inventInWorkspace(child, input, abort, {
        ...wait,
        depth: level,
        journalIssues,
      }),
  };
  return runUntilDone(context, request, tally, { nested, wait });
};

const done = (tally: Tally, phase: string, last: boolean): boolean =>
  phase === "complete" ||
  tally.cancelled ||
  Boolean(tally.journalIssues?.size) ||
  budgetReached(tally) ||
  last;

/** Checkpoint each settled round, including its partial entries on an error. */
const runUntilDone = async (
  context: InventionServiceContext,
  request: InventInput,
  tally: Tally,
  options: { readonly nested: NestedRunScope; readonly wait: WaitSeams },
): Outcome => {
  const { workspace } = request;
  const { nested, wait } = options;
  const { signal } = nested;
  const ledger = () => loadInventionLedger(context.store, workspace, OPERATION);
  let recorded: Mark = { planned: 0, dispatched: 0 };
  let stuck = false;
  let phase = "decomposing";
  for (let round = 1; round <= request.rounds; round += 1) {
    const before = await ledger();
    if (!before.ok) return before;
    phase = projectInvention(before.value).phase;
    const work =
      phase === "complete"
        ? await nestedWork(context, workspace, before.value)
        : undefined;
    if (work?.length === 0) break;
    if (await workStops(context, workspace, tally, signal)) break;

    progressFor(context, OPERATION)("round", round, request.rounds);
    const last = round === request.rounds;
    const since = recorded;
    const progressed = await runRound(context, request, tally, {
      last,
      nested: work
        ? { ...nested, resume: { ledger: before.value, work } }
        : nested,
    });
    recorded = await recordRound(context, workspace, tally, since);
    if (!progressed.ok) return progressed;
    stuck = progressed.value === 0;
    const after = await ledger();
    if (!after.ok) return after;
    // Failed child verification can leave the parent's previous pin intact.
    const stale = new Set(
      work?.flatMap(({ node_id }) =>
        tally.refusals.has(node_id) ? [node_id] : [],
      ),
    );
    const projected = projectInvention(after.value, { stale });
    phase = projected.phase;
    if (stuck) budgetBlocked(tally, pendingOf(projected));
    if (done(tally, phase, last)) break;
    if (tally.notStarted !== undefined) {
      const retry = await retryRound(context, tally, since, {
        minutes: request.wait_limit_minutes,
        signal,
        wait,
      });
      if (!retry) break;
    } else if (stuck) break;
  }
  return finishInvent(context, request, tally, {
    phase,
    stuck,
    ...(signal !== undefined && { signal }),
  });
};
