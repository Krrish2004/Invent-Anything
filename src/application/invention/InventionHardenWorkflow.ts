import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  surveyRequestOf,
  type HardenInventionInput,
} from "../../domain/invention/inventionHardenRequests.js";
import {
  surveyVerdict,
  weakLeaves,
  type HardenRound,
  type HardenStop,
} from "../../domain/invention/inventionHardenRounds.js";
import { reverifyInventionInputSchema } from "../../domain/invention/inventionReverifyRequests.js";
import { err, ok, type Result } from "../../domain/result.js";
import { workspaceArchitectureBuildGate } from "./InventionArchitectureGate.js";
import { builderAllowance } from "./InventionBudget.js";
import { builderCommand } from "./InventionDispatchRun.js";
import { strengthenLeaf, type HardenContext } from "./InventionHardenLeaf.js";
import {
  hardenOutcome,
  type HardenOutcome,
} from "./InventionHardenWorkflowResult.js";
import {
  strengthenRound,
  type HardenMemory,
  type HardenRoundPorts,
  type HardenSite,
  type HardenWork,
} from "./InventionHardenWorkflowRound.js";
import { progressFor } from "./InventionProgress.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import { parseInventionRequest } from "./InventionServiceSupport.js";
import { surveyInWorkspace } from "./InventionSurveyWorkflow.js";

const OPERATION = "harden_invention";

/** The three steps of the loop, as ports so that a test can stand in for each. */
export interface HardenPorts extends HardenRoundPorts {
  readonly survey: typeof surveyInWorkspace;
}

/** The call as the loop sees it: what every round is handed, with the survey port. */
interface Site extends HardenSite {
  readonly ports: HardenPorts;
}

/** What the loop itself remembers from round to round. */
interface Loop {
  readonly memory: HardenMemory;
  readonly rounds: HardenRound[];
  /** The strengthen brief of each leaf, from the last survey that found it weak. */
  readonly briefs: Map<string, string>;
}

/** What one survey found: the leaves surveyed, the weak ones, and the survey's limitation lines. */
interface Look extends HardenWork {
  readonly surveyed: string[];
  readonly weak: string[];
  readonly notes: readonly string[];
}

/** What a call settles before its first round. */
type Ready = Pick<HardenSite, "builder" | "command" | "rebuild">;

const refuse = (userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, {
      userMessage,
      conformsToInputContract: true,
    }),
  );

/** The builder, its command and the rebuild request, or the refusal when a leaf could not be strengthened safely. */
const readied = async (
  context: HardenContext,
  workspace: string,
): Promise<Result<Ready, AnalysisError>> => {
  const { store, probe } = context;
  const config = await store.readConfig?.(workspace, OPERATION);
  if (config !== undefined && !config.ok) return config;
  const builder = config?.value.builder;
  if (builder === undefined)
    return refuse("Declare builder in .ia/config.json to harden tests.");
  if (store.writeBrief === undefined)
    return refuse("This store cannot write briefs.");
  if (probe.snapshotFiles === undefined)
    return refuse(
      "This server cannot protect source files: the probe lacks snapshotFiles.",
    );
  const command = builderCommand(probe, builder);
  if (!command.ok) return command;
  // The splits above a strengthened leaf are stale too, and one failed rebuild must not hide the rest.
  const rebuild = parseInventionRequest(
    reverifyInventionInputSchema,
    { workspace, keep_going: true, limit: 500 },
    OPERATION,
  );
  if (!rebuild.ok) return rebuild;
  return ok({ builder, command: command.value, rebuild: rebuild.value });
};

/**
 * Survey one round's leaves: the named ones, else the request's selection, which the journal
 * answers after the first round. A node whose rebuild failed in this call is not named, since the
 * survey refuses a named node without a passing build. The brief of each surveyed leaf is
 * forgotten and that of each weak leaf remembered, so the result has the briefs of the last look
 * at each leaf. Null when the run was cancelled during the survey.
 */
const look = async (
  site: Site,
  loop: Loop,
  round: number,
  targets: readonly string[] | undefined,
): Promise<Result<Look | null, AnalysisError>> => {
  const { context, request, signal } = site;
  const sound = (ids: readonly string[]): string[] =>
    ids.filter((id) => !loop.memory.broken.has(id));
  const selection =
    request.node_ids === undefined
      ? request
      : { ...request, node_ids: sound(request.node_ids) };
  const surveyed = await site.ports.survey(
    context,
    targets === undefined
      ? surveyRequestOf(selection, { resume: round > 1 || request.resume })
      : surveyRequestOf(request, { node_ids: sound(targets), resume: true }),
    signal,
  );
  if (!surveyed.ok) return signal?.aborted === true ? ok(null) : surveyed;
  const rows = surveyed.value.survey ?? [];
  const { strengthen } = weakLeaves(rows, surveyed.value.briefs ?? []);
  for (const row of rows) loop.briefs.delete(row.node_id);
  for (const leaf of strengthen) loop.briefs.set(leaf.node_id, leaf.brief);
  const weak = rows.filter((row) => row.weak).map((row) => row.node_id);
  return ok({
    surveyed: [...new Set(rows.map((row) => row.node_id))],
    weak: [...new Set(weak)],
    strengthen,
    killed: new Map(rows.map((row) => [row.node_id, row.killed])),
    notes: surveyed.value.limitations ?? [],
  });
};

/** The record of a round: a weak leaf that was not strengthened is still weak. */
const roundOf = (
  round: number,
  found: Look,
  strengthened: readonly string[],
): HardenRound => ({
  round,
  surveyed: found.surveyed,
  weak: found.weak,
  strengthened: [...strengthened],
  still_weak: found.weak.filter((id) => !strengthened.includes(id)),
});

/** Survey, strengthen and rebuild under the same builder allowance across all rounds. */
export const hardenInWorkspace = async (
  context: HardenContext,
  request: HardenInventionInput,
  signal?: AbortSignal,
  ports: HardenPorts = {
    survey: surveyInWorkspace,
    rebuild: reverifyInWorkspace,
    strengthen: strengthenLeaf,
  },
): Promise<Result<HardenOutcome, AnalysisError>> => {
  const architecture = await workspaceArchitectureBuildGate(
    context.store,
    request.workspace,
    OPERATION,
  );
  if (!architecture.ok) return architecture;
  const ready = await readied(context, request.workspace);
  if (!ready.ok) return ready;
  const limits = await builderAllowance(context, request, OPERATION);
  if (!limits.ok) return limits;
  const site: Site = {
    context,
    request: limits.value.request,
    signal,
    ports,
    ...ready.value,
  };
  const memory: HardenMemory = {
    leaves: [],
    killedBefore: new Map(),
    broken: new Set(),
    notes: [],
  };
  const loop: Loop = { memory, rounds: [], briefs: new Map() };
  const note = progressFor(context, OPERATION);
  let surveyNotes: readonly string[] = [];
  let dry = 0;
  let targets: readonly string[] | undefined;
  let halted: HardenStop | undefined;
  let stopped: HardenStop = "round_limit";
  for (let round = 1; round <= request.max_rounds; round += 1) {
    note("round", round - 1, request.max_rounds);
    const looked =
      signal?.aborted === true
        ? ok(null)
        : await look(site, loop, round, targets);
    if (!looked.ok) return looked;
    const found = looked.value;
    if (found === null) {
      stopped = "cancelled";
      break;
    }
    // A look at the whole selection replaces what earlier surveys said; a follow-up look adds to it.
    surveyNotes =
      targets === undefined ? found.notes : [...surveyNotes, ...found.notes];
    const verdict = surveyVerdict({
      round,
      maxRounds: request.max_rounds,
      dry,
      weak: found.weak.length,
      halted,
    });
    if (verdict.stop !== undefined || found.weak.length === 0) {
      loop.rounds.push(roundOf(round, found, []));
      if (verdict.stop !== undefined) {
        stopped = verdict.stop;
        break;
      }
      dry = verdict.dry;
      targets = undefined;
      continue;
    }
    const done = await strengthenRound(site, memory, found);
    loop.rounds.push(roundOf(round, found, done.strengthened));
    halted = done.halted;
    if (halted === "journal_error" || done.strengthened.length === 0) {
      stopped = halted ?? "no_progress";
      break;
    }
    dry = 0;
    targets = done.strengthened;
  }
  return hardenOutcome(context, request, {
    rounds: loop.rounds,
    stopped,
    leaves: memory.leaves,
    briefs: loop.briefs,
    notes: [...memory.notes, ...surveyNotes, ...limits.value.notes(stopped)],
  });
};
