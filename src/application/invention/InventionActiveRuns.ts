import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import {
  claimsOfDeadOwners,
  interruptedRow,
  ownersOfClaims,
  recoveryNote,
  type ActiveRun,
  type ProcessOwner,
} from "../../domain/invention/inventionRunOwners.js";
import { ok, type Result } from "../../domain/result.js";
import type { RunJournalContext } from "./InventionRunJournal.js";
import { exclusive } from "./InventionServiceSupport.js";

/** Probe ports for the runs IA has under way and the processes that own them; members are plain functions, safe to detach. */
export interface InventionActiveRunPorts {
  /** Read the records of `.ia/active`: one per child run that has not settled. */
  readonly readActiveRuns?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<readonly ActiveRun[], AnalysisError>>;
  /** Remove the record of one run. */
  readonly clearActiveRun?: (workspace: string, id: string) => Promise<void>;
  /** True while the owner's process runs. */
  readonly ownerAlive?: (owner: ProcessOwner) => Promise<boolean>;
  /** End the processes that carry the run's token; returns how many. */
  readonly endRunProcesses?: (runId: string) => Promise<number>;
  /** This process as an owner. */
  readonly processOwner?: () => Promise<ProcessOwner>;
  /** True when the operator's stop file `.ia/stop` exists. */
  readonly stopRequested?: (workspace: string) => Promise<boolean>;
}

/** The service context with these ports on its probe; every `InventionServiceContext` is one once the probe extends them. */
export type RecoveryContext = RunJournalContext & {
  readonly probe: InventionActiveRunPorts;
};

type Alive = (owner: ProcessOwner) => Promise<boolean>;

interface Scope {
  readonly workspace: string;
  readonly operation: string;
}

const ownerKey = ({ pid, started }: ProcessOwner) => `${pid}:${started}`;

/** Ask the port once per distinct owner. An owner it cannot judge counts as alive, so nothing of it is touched. */
const askOnce = (ownerAlive: Alive): Alive => {
  const answers = new Map<string, Promise<boolean>>();
  const judge = async (owner: ProcessOwner): Promise<boolean> => {
    if (owner.started === "") return true;
    try {
      return (await ownerAlive(owner)) !== false;
    } catch {
      return true;
    }
  };
  return (owner) => {
    const key = ownerKey(owner);
    const answer = answers.get(key) ?? judge(owner);
    answers.set(key, answer);
    return answer;
  };
};

/** End what the run of a dead owner left running, then remove its record; returns the processes ended. Undefined when a port failed: the record stays, and a later call recovers the run. */
const endRun = async (
  probe: InventionActiveRunPorts,
  workspace: string,
  run: ActiveRun,
): Promise<number | undefined> => {
  const { endRunProcesses, clearActiveRun } = probe;
  if (endRunProcesses === undefined || clearActiveRun === undefined)
    return undefined;
  try {
    const ended = await endRunProcesses(run.run_id);
    await clearActiveRun(workspace, run.run_id);
    return ended;
  } catch {
    return undefined;
  }
};

/** Recover every recorded run whose owner has ended, and journal the planner and builder runs among them. */
const endDeadRuns = async (
  context: RecoveryContext,
  scope: Scope,
  alive: Alive,
  at: string,
): Promise<{ runs: number; ended: number }> => {
  const { workspace, operation } = scope;
  const read = await context.probe.readActiveRuns?.(workspace, operation);
  const rows: InventionRunRow[] = [];
  let runs = 0;
  let ended = 0;
  for (const run of read?.ok === true ? read.value : []) {
    if (await alive(run.owner)) continue;
    const killed = await endRun(context.probe, workspace, run);
    if (killed === undefined) continue;
    runs += 1;
    ended += killed;
    const row = interruptedRow(run, at);
    if (row !== undefined) rows.push(row);
  }
  try {
    if (rows.length > 0)
      await context.store.appendRunRows?.(workspace, rows, operation);
  } catch {
    // The runs are recovered all the same; only their journal rows are missing.
  }
  return { runs, ended };
};

/** The agents of the claims whose owner has ended. */
const deadAgents = async (
  claims: readonly InventionClaim[],
  alive: Alive,
): Promise<Set<string>> => {
  const dead = new Set<string>();
  for (const { agent, owner } of ownersOfClaims(claims))
    if (!(await alive(owner))) dead.add(agent);
  return dead;
};

/** Under the caller's lock, keep claims until the dead owner's last run has been cleared. */
export const recoverableClaims = async (
  probe: InventionActiveRunPorts,
  scope: Scope,
  claims: readonly InventionClaim[],
  alive?: Alive,
): Promise<ReturnType<typeof claimsOfDeadOwners>> => {
  const { readActiveRuns, ownerAlive } = probe;
  const keep = { kept: [...claims], dropped: [] };
  if (ownerAlive === undefined) return keep;
  const dead = await deadAgents(claims, alive ?? askOnce(ownerAlive));
  if (dead.size > 0 && readActiveRuns !== undefined) {
    try {
      const runs = await readActiveRuns(scope.workspace, scope.operation);
      if (!runs.ok) return keep;
      const owners = new Set(runs.value.map(({ owner }) => ownerKey(owner)));
      for (const { agent, owner } of ownersOfClaims(claims))
        if (owners.has(ownerKey(owner))) dead.delete(agent);
    } catch {
      return keep;
    }
  }
  return claimsOfDeadOwners(claims, dead);
};

/**
 * Drop the claims whose owner has ended from the workspace's claims, so their leaves are free at
 * once and not at the end of the claim; returns how many were dropped. A claim under a name that
 * names no owner (a person's, or the old `ia-dispatch-1`) is kept. The claims are read without the
 * lock first; it is taken only when a claim is to be dropped, and they are read again under it.
 * Never throws: a store that keeps no claims and a port that fails drop nothing. It must not be
 * called inside an `exclusive` task.
 */
export const dropDeadClaims = async (
  context: RecoveryContext,
  workspace: string,
  operation: string,
  alive?: Alive,
): Promise<number> => {
  const { readClaims, writeClaims } = context.store;
  const { ownerAlive } = context.probe;
  const asks =
    alive ?? (ownerAlive === undefined ? undefined : askOnce(ownerAlive));
  if (readClaims === undefined || writeClaims === undefined) return 0;
  if (asks === undefined) return 0;
  const scope = { workspace, operation };
  try {
    const seen = await readClaims(workspace, operation);
    if (!seen.ok || (await deadAgents(seen.value, asks)).size === 0) return 0;
    const dropped = await exclusive(
      context.store,
      context.queue,
      scope,
      async (): Promise<Result<number, AnalysisError>> => {
        const claims = await readClaims(workspace, operation);
        if (!claims.ok) return claims;
        const split = await recoverableClaims(
          context.probe,
          scope,
          claims.value,
          asks,
        );
        if (split.dropped.length === 0) return ok(0);
        const written = await writeClaims(workspace, split.kept, operation);
        return written.ok ? ok(split.dropped.length) : written;
      },
    );
    return dropped.ok ? dropped.value : 0;
  } catch {
    return 0;
  }
};

/**
 * Recover what a call that ended without settling left behind, with no command from the operator.
 * Each recorded run whose owner has ended has its processes ended and its record removed, and a
 * planner or builder run gets a `not_started` journal row; then the claims of dead owners are
 * dropped. Returns the sentence of what was done, or undefined when there was nothing to do, the
 * probe has no record or owner port, or the ports failed: recovery never fails the call it serves.
 * It must not be called inside an `exclusive` task.
 */
export const recoverInterrupted = async (
  context: RecoveryContext,
  workspace: string,
  operation: string,
  now: () => Date = () => new Date(),
): Promise<string | undefined> => {
  const { readActiveRuns, ownerAlive } = context.probe;
  if (readActiveRuns === undefined || ownerAlive === undefined)
    return undefined;
  const alive = askOnce(ownerAlive);
  const scope = { workspace, operation };
  let found = { runs: 0, ended: 0 };
  try {
    found = await endDeadRuns(context, scope, alive, now().toISOString());
  } catch {
    // Records that cannot be read are left for a later call.
  }
  const claims = await dropDeadClaims(context, workspace, operation, alive);
  return recoveryNote({ ...found, claims });
};
